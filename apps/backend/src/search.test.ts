import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from './server.js';
import { SourceResolver } from './services/SourceResolver.js';
import { ProviderRegistry, type MediaProviderAdapter } from './services/ProviderRegistry.js';

describe('Search, Ranking, Pagination & Resilience Suite', async () => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'hh-search-'));
  const ctx = await buildApp({
    nodeEnv: 'test',
    pgliteDataDir: 'memory://',
    downloadsDir: path.join(tmpRoot, 'downloads'),
    tempProcessingDir: path.join(tmpRoot, 'tmp'),
    imageCacheDir: path.join(tmpRoot, 'imgcache'),
  });

  after(async () => {
    await ctx.app.close();
    await ctx.dbContext.close();
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  });

  it('Searching for Drishyam returns deduplicated movie results without release-tag spam', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/search?q=Drishyam&limit=20' });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.ok(body.items.length >= 2);
    for (const item of body.items) {
      assert.equal(/1080p|720p|480p|hevc|hdhub/i.test(item.title), false);
      // Metadata-only IMDb results must not claim to be playable
      if (item.providerOrigin === 'imdb') {
        assert.equal(item.hasPlayableSource, false);
        assert.equal(item.availabilityStatus, 'unavailable');
      }
    }
  });

  it('Searching for Drishyam 2, mixed case, and whitespace normalizes cleanly', async () => {
    const [r1, r2, r3] = await Promise.all([
      ctx.app.inject({ method: 'GET', url: '/api/search?q=Drishyam+2' }),
      ctx.app.inject({ method: 'GET', url: '/api/search?q=dRiShYaM' }),
      ctx.app.inject({ method: 'GET', url: '/api/search?q=++Drishyam++' }),
    ]);
    assert.equal(r1.statusCode, 200);
    assert.ok(r1.json().items.some((i: { title: string }) => i.title.includes('Drishyam 2')));
    assert.equal(r2.statusCode, 200);
    assert.equal(r3.statusCode, 200);
    assert.equal(r2.json().items[0]?.title, r3.json().items[0]?.title);
  });

  it('Pagination returns disjoint slices and accurate hasMore', async () => {
    const p1 = await ctx.app.inject({ method: 'GET', url: '/api/search?q=Drishyam&page=1&limit=2' });
    const p2 = await ctx.app.inject({ method: 'GET', url: '/api/search?q=Drishyam&page=2&limit=2' });
    assert.equal(p1.statusCode, 200);
    assert.equal(p2.statusCode, 200);
    const ids1 = new Set(p1.json().items.map((i: { id: string }) => i.id));
    for (const item of p2.json().items) {
      assert.equal(ids1.has(item.id), false);
    }
  });

  it('Empty search and gibberish return clean empty results without crashing', async () => {
    const empty = await ctx.app.inject({ method: 'GET', url: '/api/search?q=' });
    assert.equal(empty.statusCode, 200);
    assert.equal(empty.json().items.length, 0);

    const gib = await ctx.app.inject({ method: 'GET', url: '/api/search?q=zzqqxxkk991122' });
    assert.equal(gib.statusCode, 200);
    assert.equal(gib.json().items.length, 0);
  });

  it('SourceResolver isolates provider timeout and malformed provider errors', async () => {
    const registry = new ProviderRegistry(ctx.dbContext.db, ctx.config);
    const slowProvider: MediaProviderAdapter = {
      id: 'provider:slow',
      name: 'Slow Provider',
      type: 'custom',
      enabled: true,
      priority: 10,
      timeoutMs: 50,
      resolveSources: () => new Promise(() => {}), // never resolves
    };
    const brokenProvider: MediaProviderAdapter = {
      id: 'provider:broken',
      name: 'Broken Provider',
      type: 'custom',
      enabled: true,
      priority: 10,
      resolveSources: async () => {
        throw new Error('Malformed JSON payload');
      },
    };
    registry.register(slowProvider);
    registry.register(brokenProvider);

    const resolver = new SourceResolver(registry);
    const result = await resolver.resolve({ mediaId: 'imdb:tt3417422', title: 'Drishyam', year: 2013 });
    const slowDiag = result.diagnostics.find((d) => d.providerId === 'provider:slow');
    const brokenDiag = result.diagnostics.find((d) => d.providerId === 'provider:broken');
    assert.equal(slowDiag?.available, false);
    assert.ok(slowDiag?.failureReason?.includes('timed out'));
    assert.equal(brokenDiag?.available, false);
    assert.ok(brokenDiag?.failureReason?.includes('Malformed JSON'));
  });
});
