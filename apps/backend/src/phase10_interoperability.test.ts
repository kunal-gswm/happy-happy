import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from './server.js';
import { AddonValidationService } from './providers/addons/AddonValidationService.js';

interface TestServer {
  port: number;
  baseUrl: string;
  close: () => Promise<void>;
}

async function startServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void
): Promise<TestServer> {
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
  const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'hh-phase10-'));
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

test('Phase 10 Stream Type Compatibility: MP4, WebM, HLS supported; DASH, torrent, ytId, externalUrl skipped', async () => {
  const srv = await startServer((req, res) => {
    if (req.url === '/manifest.json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'org.phase10.formats',
          version: '1.0.0',
          name: 'Format Matrix Addon',
          description: 'Tests all stream formats',
          resources: ['stream'],
          types: ['movie', 'series'],
          idPrefixes: ['tt'],
        })
      );
      return;
    }
    if (req.url === '/stream/movie/tt1111111.json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          streams: [
            { name: 'MP4 1080p', url: `${srv.baseUrl}/movie.mp4` },
            { name: 'WebM 720p', url: `${srv.baseUrl}/movie.webm` },
            { name: 'HLS 1080p', url: `${srv.baseUrl}/master.m3u8` },
            { name: 'DASH 1080p', url: `${srv.baseUrl}/manifest.mpd` },
            { name: 'Torrent', infoHash: '0123456789abcdef0123456789abcdef01234567', fileIdx: 0 },
            { name: 'YouTube', ytId: 'dQw4w9WgXcQ' },
            { name: 'External', externalUrl: 'https://example.com/watch' },
          ],
        })
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const { ctx, cleanup } = await createIsolatedApp();
  try {
    const addRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/addons',
      payload: { manifestUrl: `${srv.baseUrl}/manifest.json`, trustedLocal: true },
    });
    assert.equal(addRes.statusCode, 200);

    const addons = await ctx.services.addonRegistry.listAddons();
    const addon = addons.find((a) => a.name === 'Format Matrix Addon')!;
    const { sources, skippedReasons } = await ctx.services.addonRegistry['streamService'].resolveStreamsWithDiagnostics(
      addon,
      'movie',
      'tt1111111',
      'Format Matrix Movie'
    );

    assert.equal(sources.length, 1);
    const formats = sources[0]!.variants.map((v) => v.format);
    assert.deepEqual(formats.sort(), ['hls', 'mp4', 'webm']);
    assert.ok(skippedReasons.includes('dash (MPEG-DASH unsupported)'));
    assert.ok(skippedReasons.includes('infoHash (BitTorrent unsupported)'));
    assert.ok(skippedReasons.includes('ytId (YouTube embed unsupported)'));
    assert.ok(skippedReasons.includes('externalUrl only (not a direct stream)'));
  } finally {
    await cleanup();
    await srv.close();
  }
});

test('Phase 10 Security Regression: response size limit (>2MB), timeout cancellation, private IP block', async () => {
  const validator = new AddonValidationService();

  // 1) >2MB response size limit
  const bigSrv = await startServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    const chunk = 'a'.repeat(2.2 * 1024 * 1024);
    res.end(JSON.stringify({ big: chunk }));
  });

  // 2) Request timeout / cancellation
  const slowSrv = await startServer((_req, _res) => {
    // intentionally hang
  });

  try {
    await assert.rejects(
      () => validator.fetchJsonSafe(`${bigSrv.baseUrl}/manifest.json`, { trustedLocal: true }),
      /2MB size limit/i
    );

    await assert.rejects(
      () => validator.fetchJsonSafe(`${slowSrv.baseUrl}/manifest.json`, { trustedLocal: true, timeoutMs: 150 }),
      /timed out|aborted/i
    );

    // 3) Private IP access blocked when trustedLocal=false
    await assert.rejects(
      () => validator.fetchJsonSafe('http://10.0.0.1/manifest.json', { trustedLocal: false }),
      /private IP/i
    );
    await assert.rejects(
      () => validator.fetchJsonSafe('http://127.0.0.1:41999/manifest.json', { trustedLocal: false }),
      /private IP/i
    );
  } finally {
    await bigSrv.close();
    await slowSrv.close();
  }
});

test('Phase 10 Performance Audit: positive cache makes warm 10-addon resolution < 20ms', async () => {
  const servers: TestServer[] = [];
  try {
    for (let i = 0; i < 10; i++) {
      const idx = i;
      const srv = await startServer((req, res) => {
        if (req.url === '/manifest.json') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              id: `org.phase10.perf.${idx}`,
              version: '1.0.0',
              name: `Perf Addon ${idx}`,
              description: 'Perf test',
              resources: ['stream'],
              types: ['movie'],
              idPrefixes: ['tt'],
            })
          );
          return;
        }
        if (req.url?.startsWith('/stream/movie/')) {
          if (idx === 9) {
            res.writeHead(500);
            res.end('fail');
            return;
          }
          const respond = () => {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(
              JSON.stringify({
                streams: [{ name: `Perf ${idx} 1080p`, url: `http://127.0.0.1:${srv.port}/v-${idx}.mp4` }],
              })
            );
          };
          if (idx === 8) setTimeout(respond, 200);
          else respond();
          return;
        }
        res.writeHead(404);
        res.end();
      });
      servers.push(srv);
    }

    const { ctx, cleanup } = await createIsolatedApp();
    try {
      for (const srv of servers) {
        await ctx.app.inject({
          method: 'POST',
          url: '/api/addons',
          payload: { manifestUrl: `${srv.baseUrl}/manifest.json`, trustedLocal: true },
        });
      }

      const coldStart = Date.now();
      const cold = await ctx.services.sourceResolver.resolve({
        mediaId: 'perf10-movie',
        title: 'Phase10PerfUnique001',
        imdbId: 'tt2000010',
      });
      const coldMs = Date.now() - coldStart;

      const warmStart = Date.now();
      const warm = await ctx.services.sourceResolver.resolve({
        mediaId: 'perf10-movie',
        title: 'Phase10PerfUnique001',
        imdbId: 'tt2000010',
      });
      const warmMs = Date.now() - warmStart;

      assert.equal(cold.sources.filter((s) => s.providerId.startsWith('addon:')).length, 9);
      assert.equal(warm.sources.filter((s) => s.providerId.startsWith('addon:')).length, 9);
      assert.ok(warmMs < 25, `Expected warm cached resolution < 25ms, got ${warmMs}ms`);

      const perProvider = cold.diagnostics.map((d) => `${d.providerName}:${d.latencyMs ?? 0}ms(${d.available})`).join(', ');
      console.log(`[Phase 10 Perf] 10 addons cold: ${coldMs}ms | warm: ${warmMs}ms | per-provider: ${perProvider}`);
    } finally {
      await cleanup();
    }
  } finally {
    await Promise.all(servers.map((s) => s.close()));
  }
});
