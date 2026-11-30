import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from './server.js';
import { buildSourceQueryFromDetail } from './services/ProviderRegistry.js';
import { evaluateArchiveCandidate } from './providers/archive/ArchiveMatcher.js';

async function startServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void
) {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Bind failed');
  return {
    port: addr.port,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

async function createIsolatedApp() {
  const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'hh-diag-'));
  const ctx = await buildApp({
    nodeEnv: 'test',
    pgliteDataDir: 'memory://',
    downloadsDir: path.join(tempDir, 'dl'),
    tempProcessingDir: path.join(tempDir, 'tmp'),
    imageCacheDir: path.join(tempDir, 'img'),
  });
  return {
    ctx,
    cleanup: async () => {
      await ctx.app.close();
      await fsp.rm(tempDir, { recursive: true, force: true });
    },
  };
}

test('Year preservation & validation: 2016 stays 2016, missing stays undefined, 2016 vs 2026 rejects', () => {
  const q2016 = buildSourceQueryFromDetail({
    id: 'imdb:tt5052448',
    title: 'Dishoom',
    category: 'movie',
    releaseYear: 2016,
    genres: ['Action'],
    externalIds: { imdbId: 'tt5052448' },
    artwork: {},
    providerOrigin: 'imdb',
    hasPlayableSource: false,
    availabilityStatus: 'unavailable',
    cast: [],
    similar: [],
    productionCompanies: [],
    crew: [],
    directors: [],
  });
  assert.equal(q2016.year, 2016);

  const qMissing = buildSourceQueryFromDetail({
    id: 'imdb:tt0000001',
    title: 'Unknown Year Film',
    category: 'movie',
    genres: [],
    externalIds: {},
    artwork: {},
    providerOrigin: 'imdb',
    hasPlayableSource: false,
    availabilityStatus: 'unavailable',
    cast: [],
    similar: [],
    productionCompanies: [],
    crew: [],
    directors: [],
  });
  assert.equal(qMissing.year, undefined);

  const mismatch = evaluateArchiveCandidate(
    { title: 'The Odyssey', year: 2026, category: 'movie' },
    { identifier: 'odyssey-2016', title: 'The Odyssey', year: 2016, durationSeconds: 6000 }
  );
  assert.equal(mismatch.outcome, 'REJECT');
  assert.match(mismatch.reason, /2026.*2016|year mismatch/i);
});

test('SourceResolver diagnostics: reports addons, not_configured Jellyfin, disabled providers, and isolates errors', async () => {
  const addonSrv = await startServer((req, res) => {
    if (req.url === '/manifest.json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'org.diag.addon',
          version: '1.0.0',
          name: 'Diag Addon',
          description: 'Test addon',
          resources: ['stream'],
          types: ['movie'],
          idPrefixes: ['tt'],
        })
      );
      return;
    }
    if (req.url === '/stream/movie/tt33764258.json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          streams: [{ name: '1080p MP4', url: `${addonSrv.baseUrl}/movie.mp4` }],
        })
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const { ctx, cleanup } = await createIsolatedApp();
  try {
    await ctx.app.inject({
      method: 'POST',
      url: '/api/addons',
      payload: { manifestUrl: `${addonSrv.baseUrl}/manifest.json`, trustedLocal: true },
    });

    // Disable Internet Archive to verify disabled provider diagnostic without querying it
    await ctx.services.providerRegistry.setProviderEnabled('provider:archive', false);

    const res = await ctx.services.sourceResolver.resolve({
      mediaId: 'imdb:tt33764258',
      title: 'The Odyssey',
      year: 2026,
      imdbId: 'tt33764258',
      category: 'movie',
    });

    assert.equal(res.sources.length, 1);
    assert.equal(res.sources[0]!.providerName, 'Diag Addon');

    const addonDiag = res.diagnostics.find((d) => d.providerName === 'Diag Addon');
    const jfDiag = res.diagnostics.find((d) => d.providerId === 'provider:jellyfin');
    const archDiag = res.diagnostics.find((d) => d.providerId === 'provider:archive');

    assert.ok(addonDiag && addonDiag.available === true);
    assert.ok(jfDiag && jfDiag.status === 'not_configured' && jfDiag.enabled === false);
    assert.ok(archDiag && archDiag.status === 'disabled' && archDiag.enabled === false);
  } finally {
    await cleanup();
    await addonSrv.close();
  }
});
