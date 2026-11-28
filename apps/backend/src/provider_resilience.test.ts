import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { deduplicateMediaResults, resolvePosterUrl } from '@happy-happy/shared';
import { SourceResolver } from './services/SourceResolver.js';
import { ProviderRegistry, type MediaProviderAdapter } from './services/ProviderRegistry.js';
import { createDatabase } from '@happy-happy/db';
import { loadConfig } from './config.js';

describe('Provider Reliability & Edge-Case Suite', async () => {
  const dbCtx = await createDatabase({ pgliteDataDir: 'memory://' });
  const config = loadConfig();

  it('SourceResolver isolates HTTP 429, HTTP 500, invalid JSON, timeout, and empty providers', async () => {
    const registry = new ProviderRegistry(dbCtx.db, config);
    // Disable network providers for isolated deterministic unit test
    await registry.setProviderEnabled('provider:archive', false);
    await registry.setProviderEnabled('provider:jellyfin', false);

    const makeFailing = (id: string, errMsg: string): MediaProviderAdapter => ({
      id,
      name: id,
      type: 'custom',
      enabled: true,
      priority: 50,
      resolveSources: async () => {
        throw new Error(errMsg);
      },
    });

    registry.register(makeFailing('provider:429', 'HTTP 429 Too Many Requests'));
    registry.register(makeFailing('provider:500', 'HTTP 500 Internal Server Error'));
    registry.register(makeFailing('provider:badjson', 'Unexpected token < in JSON'));
    registry.register({
      id: 'provider:timeout',
      name: 'Timeout Provider',
      type: 'custom',
      enabled: true,
      priority: 50,
      timeoutMs: 40,
      resolveSources: () => new Promise(() => {}),
    });
    registry.register({
      id: 'provider:empty',
      name: 'Empty Provider',
      type: 'custom',
      enabled: true,
      priority: 50,
      resolveSources: async () => ({
        sources: [],
        diagnostic: {
          providerId: 'provider:empty',
          providerName: 'Empty Provider',
          available: false,
          lastValidation: new Date().toISOString(),
          failureReason: 'Empty response',
        },
      }),
    });

    const resolver = new SourceResolver(registry);
    const res = await resolver.resolve({ mediaId: 'imdb:tt3417422', title: 'Drishyam', year: 2013 });

    assert.equal(res.sources.length, 0);
    assert.ok(res.diagnostics.some((d) => d.providerId === 'provider:429' && d.failureReason?.includes('429')));
    assert.equal(
      res.diagnostics.some((d) => d.providerId === 'provider:500' && d.failureReason?.includes('500')),
      true
    );
    assert.equal(
      res.diagnostics.some((d) => d.providerId === 'provider:timeout' && d.failureReason?.includes('timed out')),
      true
    );
  });

  it('Handles missing metadata, missing poster, invalid image URL, and duplicate results', () => {
    const deduped = deduplicateMediaResults([
      {
        id: 'a1',
        title: 'Obscure Film',
        category: 'movie',
        genres: [],
        externalIds: {},
        artwork: { posterW500: 'javascript:alert(1)' },
        providerOrigin: 'archive',
      },
      {
        id: 'a2',
        title: 'Obscure Film',
        category: 'movie',
        genres: [],
        externalIds: {},
        artwork: {},
        providerOrigin: 'imdb',
      },
    ]);
    assert.equal(deduped.length, 1);
    const fallback = resolvePosterUrl(deduped[0].artwork, deduped[0].title);
    assert.ok(fallback.startsWith('data:image/svg+xml'));
  });
});
