import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { buildApp } from './server.js';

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
  const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'hh-phase11-'));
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

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx]!;
}

test('Phase 11 Cache Integrity: enable/disable/remove, auth change, manifest refresh, and user isolation', async () => {
  let manifestVersion = '1.0.0';
  let expectedToken = 'token-v1';
  let upstreamStreamCalls = 0;

  const addonSrv = await startServer((req, res) => {
    if (req.headers['x-auth'] !== expectedToken) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }
    if (req.url === '/manifest.json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'org.phase11.cache',
          version: manifestVersion,
          name: `Cache Test Addon v${manifestVersion}`,
          description: 'Cache integrity test',
          resources: ['stream'],
          types: ['movie'],
          idPrefixes: ['tt'],
        })
      );
      return;
    }
    if (req.url === '/stream/movie/tt3000001.json') {
      upstreamStreamCalls += 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          streams: [
            {
              name: `Stream-${expectedToken}-v${manifestVersion}`,
              url: `${addonSrv.baseUrl}/v-${expectedToken}.mp4`,
            },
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
    // 1) Addon enabled -> source appears
    const addRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/addons',
      payload: {
        manifestUrl: `${addonSrv.baseUrl}/manifest.json`,
        trustedLocal: true,
        authHeaders: { 'X-Auth': 'token-v1' },
      },
    });
    assert.equal(addRes.statusCode, 200);
    const addonId = (addRes.json() as { addon: { id: string } }).addon.id;

    const r1 = await ctx.services.sourceResolver.resolve({
      mediaId: 'cache-test-1',
      title: 'Phase11CacheUniqueTitle',
      imdbId: 'tt3000001',
      userId: 'user-a',
    });
    assert.equal(r1.sources.filter((s) => s.providerId === addonId).length, 1);
    assert.equal(upstreamStreamCalls, 1);

    // 2) User isolation: user-b does NOT reuse user-a's SourceResolver positiveCache entry
    const rUserB = await ctx.services.sourceResolver.resolve({
      mediaId: 'cache-test-1',
      title: 'Phase11CacheUniqueTitle',
      imdbId: 'tt3000001',
      userId: 'user-b',
    });
    assert.equal(rUserB.sources.filter((s) => s.providerId === addonId).length, 1);

    // 3) Addon disabled -> source disappears immediately (not returned from positiveCache)
    const disRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/addons/${encodeURIComponent(addonId)}`,
      payload: { enabled: false },
    });
    assert.equal(disRes.statusCode, 200);

    const rDisabled = await ctx.services.sourceResolver.resolve({
      mediaId: 'cache-test-1',
      title: 'Phase11CacheUniqueTitle',
      imdbId: 'tt3000001',
      userId: 'user-a',
    });
    assert.equal(rDisabled.sources.filter((s) => s.providerId === addonId).length, 0);

    // Re-enable
    await ctx.app.inject({
      method: 'PATCH',
      url: `/api/addons/${encodeURIComponent(addonId)}`,
      payload: { enabled: true },
    });

    // 4) Auth headers changed -> old cached result is NOT reused
    expectedToken = 'token-v2';
    const reAddRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/addons',
      payload: {
        manifestUrl: `${addonSrv.baseUrl}/manifest.json`,
        trustedLocal: true,
        authHeaders: { 'X-Auth': 'token-v2' },
      },
    });
    assert.equal(reAddRes.statusCode, 200);

    const rNewAuth = await ctx.services.sourceResolver.resolve({
      mediaId: 'cache-test-1',
      title: 'Phase11CacheUniqueTitle',
      imdbId: 'tt3000001',
      userId: 'user-a',
    });
    const authSrc = rNewAuth.sources.find((s) => s.providerId === addonId);
    assert.ok(authSrc);
    assert.match(authSrc.variants[0]!.streamUrl, /v-token-v2\.mp4/);

    // 5) Manifest changed -> refresh invalidates stale capabilities
    manifestVersion = '2.0.0';
    const refRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/addons/${encodeURIComponent(addonId)}/refresh`,
    });
    assert.equal(refRes.statusCode, 200);
    const rRefreshed = await ctx.services.sourceResolver.resolve({
      mediaId: 'cache-test-1',
      title: 'Phase11CacheUniqueTitle',
      imdbId: 'tt3000001',
      userId: 'user-a',
    });
    assert.equal(rRefreshed.sources.find((s) => s.providerId === addonId)?.providerName, 'Cache Test Addon v2.0.0');

    // 6) Addon removed -> cached source disappears immediately
    const delRes = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/addons/${encodeURIComponent(addonId)}`,
    });
    assert.equal(delRes.statusCode, 200);
    const rRemoved = await ctx.services.sourceResolver.resolve({
      mediaId: 'cache-test-1',
      title: 'Phase11CacheUniqueTitle',
      imdbId: 'tt3000001',
      userId: 'user-a',
    });
    assert.equal(rRemoved.sources.filter((s) => s.providerId === addonId).length, 0);
  } finally {
    await cleanup();
    await addonSrv.close();
  }
});

test('Phase 11 Performance: high-res 1/5/10 addon benchmarks + 100 repeated warm-cache p50/p95/p99', async () => {
  const servers: TestServer[] = [];
  try {
    for (let i = 0; i < 10; i++) {
      const idx = i;
      const srv = await startServer((req, res) => {
        if (req.url === '/manifest.json') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              id: `org.phase11.bench.${idx}`,
              version: '1.0.0',
              name: `Bench Addon ${idx}`,
              description: 'Benchmark',
              resources: ['stream'],
              types: ['movie'],
              idPrefixes: ['tt'],
            })
          );
          return;
        }
        if (req.url?.startsWith('/stream/movie/')) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              streams: [{ name: `Bench ${idx} 1080p`, url: `http://127.0.0.1:${srv.port}/b-${idx}.mp4` }],
            })
          );
          return;
        }
        res.writeHead(404);
        res.end();
      });
      servers.push(srv);
    }

    const { ctx, cleanup } = await createIsolatedApp();
    try {
      // Disable Internet Archive built-in provider so benchmark isolates addon + local resolver overhead deterministically
      await ctx.services.providerRegistry.setProviderEnabled('internet-archive', false).catch(() => {});

      const measureCold = async (count: number, imdbId: string) => {
        const t0 = performance.now();
        const res = await ctx.services.sourceResolver.resolve({
          mediaId: `bench-${count}`,
          title: `Phase11BenchTitle${count}`,
          imdbId,
        });
        const t1 = performance.now();
        const ser0 = performance.now();
        JSON.stringify(res);
        const serMs = performance.now() - ser0;
        return {
          coldMs: t1 - t0,
          serMs,
          providersQueried: res.diagnostics.length,
          usableSources: res.sources.filter((s) => s.providerId.startsWith('addon:')).length,
        };
      };

      // 1 addon
      await ctx.app.inject({
        method: 'POST',
        url: '/api/addons',
        payload: { manifestUrl: `${servers[0]!.baseUrl}/manifest.json`, trustedLocal: true },
      });
      const b1 = await measureCold(1, 'tt4000001');

      // 5 addons
      for (let i = 1; i < 5; i++) {
        await ctx.app.inject({
          method: 'POST',
          url: '/api/addons',
          payload: { manifestUrl: `${servers[i]!.baseUrl}/manifest.json`, trustedLocal: true },
        });
      }
      const b5 = await measureCold(5, 'tt4000005');

      // 10 addons
      for (let i = 5; i < 10; i++) {
        await ctx.app.inject({
          method: 'POST',
          url: '/api/addons',
          payload: { manifestUrl: `${servers[i]!.baseUrl}/manifest.json`, trustedLocal: true },
        });
      }
      const b10 = await measureCold(10, 'tt4000010');

      // 100 repeated warm-cache requests
      const warmTotals: number[] = [];
      const warmSers: number[] = [];
      for (let i = 0; i < 100; i++) {
        const w0 = performance.now();
        const res = await ctx.services.sourceResolver.resolve({
          mediaId: 'bench-10',
          title: 'Phase11BenchTitle10',
          imdbId: 'tt4000010',
        });
        const w1 = performance.now();
        const s0 = performance.now();
        JSON.stringify(res);
        const s1 = performance.now();
        warmTotals.push(w1 - w0);
        warmSers.push(s1 - s0);
      }

      const sortedTot = [...warmTotals].sort((a, b) => a - b);
      const sortedSer = [...warmSers].sort((a, b) => a - b);
      const p50 = percentile(sortedTot, 50);
      const p95 = percentile(sortedTot, 95);
      const p99 = percentile(sortedTot, 99);
      const serP50 = percentile(sortedSer, 50);

      assert.equal(b1.usableSources, 1);
      assert.equal(b5.usableSources, 5);
      assert.equal(b10.usableSources, 10);
      assert.ok(p99 < 10, `Expected warm p99 < 10ms, got ${p99.toFixed(3)}ms`);

      console.log(
        `[Phase 11 Bench] 1 addon cold: ${b1.coldMs.toFixed(2)}ms (${b1.providersQueried} providers) | ` +
          `5 addons cold: ${b5.coldMs.toFixed(2)}ms (${b5.providersQueried} providers) | ` +
          `10 addons cold: ${b10.coldMs.toFixed(2)}ms (${b10.providersQueried} providers)`
      );
      console.log(
        `[Phase 11 Warm 100x] p50=${p50.toFixed(3)}ms | p95=${p95.toFixed(3)}ms | p99=${p99.toFixed(3)}ms | serialization p50=${serP50.toFixed(3)}ms`
      );
    } finally {
      await cleanup();
    }
  } finally {
    await Promise.all(servers.map((s) => s.close()));
  }
});
