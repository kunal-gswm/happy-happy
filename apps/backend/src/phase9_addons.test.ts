import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from './server.js';
import { AddonValidationService } from './providers/addons/AddonValidationService.js';

interface TestAddonServer {
  port: number;
  baseUrl: string;
  close: () => Promise<void>;
}

async function startHttpServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void
): Promise<TestAddonServer> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind test HTTP server');
  }
  return {
    port: addr.port,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

async function createIsolatedApp() {
  const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'hh-phase9-'));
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

test('Phase 9 Security: fetchJsonSafe blocks redirect SSRF to private/metadata IPs and >3 hops', async () => {
  const validator = new AddonValidationService();
  const originalFetch = globalThis.fetch;
  try {
    // 1) Redirect to AWS IMDS 169.254.169.254
    globalThis.fetch = (async () =>
      new Response(null, {
        status: 302,
        headers: { location: 'http://169.254.169.254/latest/meta-data/' },
      })) as typeof fetch;

    await assert.rejects(
      () => validator.fetchJsonSafe('https://public-addon.example/manifest.json', { trustedLocal: false }),
      /private IP/i
    );

    // 2) Redirect to RFC1918 192.168.1.1
    globalThis.fetch = (async () =>
      new Response(null, {
        status: 307,
        headers: { location: 'http://192.168.1.1/admin' },
      })) as typeof fetch;

    await assert.rejects(
      () => validator.fetchJsonSafe('https://public-addon.example/manifest.json', { trustedLocal: false }),
      /private IP/i
    );

    // 3) >3 redirect hops rejected
    let hop = 0;
    globalThis.fetch = (async () => {
      hop += 1;
      return new Response(null, {
        status: 302,
        headers: { location: `https://public-addon.example/hop-${hop}` },
      });
    }) as typeof fetch;

    await assert.rejects(
      () => validator.fetchJsonSafe('https://public-addon.example/manifest.json', { trustedLocal: false }),
      /maximum redirect hops/i
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Phase 9 Protocol: idPrefixes filtering, unsupported stream diagnostics, and DASH requiresTranscode', async () => {
  let kitsuStreamRequests = 0;

  const kitsuAddon = await startHttpServer((req, res) => {
    if (req.url === '/manifest.json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'org.phase9.kitsu',
          version: '1.0.0',
          name: 'Kitsu Prefix Addon',
          description: 'Only handles kitsu: IDs',
          resources: [{ name: 'stream', types: ['movie'], idPrefixes: ['kitsu:'] }],
          types: ['movie'],
          idPrefixes: ['kitsu:'],
        })
      );
      return;
    }
    kitsuStreamRequests += 1;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ streams: [] }));
  });

  const torrentOnlyAddon = await startHttpServer((req, res) => {
    if (req.url === '/manifest.json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'org.phase9.torrentonly',
          version: '1.0.0',
          name: 'Torrent Only Addon',
          description: 'Returns only unsupported stream types',
          resources: ['stream'],
          types: ['movie'],
          idPrefixes: ['tt'],
        })
      );
      return;
    }
    if (req.url === '/stream/movie/tt1234567.json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          streams: [
            { name: 'Torrent', infoHash: '0123456789abcdef0123456789abcdef01234567', fileIdx: 0 },
            { name: 'YouTube', ytId: 'dQw4w9WgXcQ' },
            { name: 'External', externalUrl: 'https://example.org/watch/tt1234567' },
          ],
        })
      );
      return;
    }
    if (req.url === '/en.vtt') {
      res.writeHead(200, { 'content-type': 'text/vtt; charset=utf-8' });
      res.end('WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nTrusted local subtitle\n');
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const diagAddon = await startHttpServer((req, res) => {
    if (req.url === '/manifest.json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'org.phase9.diag',
          version: '1.0.0',
          name: 'Diagnostics & Format Addon',
          description: 'Returns DASH and MP4 streams',
          resources: ['stream'],
          types: ['movie'],
          idPrefixes: ['tt'],
        })
      );
      return;
    }
    if (req.url === '/stream/movie/tt1234567.json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          streams: [
            { name: 'DASH 1080p', url: `${diagAddon.baseUrl}/video.mpd` },
            {
              name: 'Direct MP4 720p',
              url: `${diagAddon.baseUrl}/video.mp4`,
              subtitles: [{ id: 'en', url: `${diagAddon.baseUrl}/en.vtt`, lang: 'en' }],
            },
          ],
        })
      );
      return;
    }
    if (req.url === '/en.vtt') {
      res.writeHead(200, { 'content-type': 'text/vtt; charset=utf-8' });
      res.end('WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nTrusted local subtitle\n');
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const { ctx, cleanup } = await createIsolatedApp();
  try {
    const res1 = await ctx.app.inject({
      method: 'POST',
      url: '/api/addons',
      payload: { manifestUrl: `${kitsuAddon.baseUrl}/manifest.json`, trustedLocal: true },
    });
    assert.equal(res1.statusCode, 200);

    const res2 = await ctx.app.inject({
      method: 'POST',
      url: '/api/addons',
      payload: { manifestUrl: `${diagAddon.baseUrl}/manifest.json`, trustedLocal: true },
    });
    assert.equal(res2.statusCode, 200);

    const res3 = await ctx.app.inject({
      method: 'POST',
      url: '/api/addons',
      payload: { manifestUrl: `${torrentOnlyAddon.baseUrl}/manifest.json`, trustedLocal: true },
    });
    assert.equal(res3.statusCode, 200);

    const resolved = await ctx.services.sourceResolver.resolve({
      mediaId: 'movie-phase9-diag',
      title: 'Diagnostic Movie',
      imdbId: 'tt1234567',
    });

    // kitsu: addon must NOT be queried for tt1234567
    assert.equal(kitsuStreamRequests, 0);

    // Should have MP4 (native) and DASH (requiresTranscode: true) variants
    const addonSources = resolved.sources.filter((s) => s.providerId.startsWith('addon:'));
    const allVariants = addonSources.flatMap((s) => s.variants);
    const mp4Variant = allVariants.find((v) => v.format === 'mp4');
    const dashVariant = allVariants.find((v) => v.format === 'dash');
    assert.ok(mp4Variant, 'Expected MP4 variant');
    assert.equal(mp4Variant.requiresTranscode, false);
    assert.ok(addonSources.some((s) => s.subtitles.length === 1), 'Expected 1 subtitle track');

    assert.ok(dashVariant, 'Expected DASH variant');
    assert.equal(dashVariant.requiresTranscode, true);

    // Diagnostic for torrentOnlyAddon should report skipped unsupported streams
    const diagEntry = resolved.diagnostics.find((d) => d.providerName === 'Torrent Only Addon');
    assert.ok(diagEntry, 'Expected diagnostic entry for torrentOnlyAddon');
    assert.equal(diagEntry.available, false);
    assert.match(diagEntry.failureReason ?? '', /infoHash \(BitTorrent unsupported\)/);
    assert.match(diagEntry.failureReason ?? '', /ytId \(YouTube embed unsupported\)/);
    assert.match(diagEntry.failureReason ?? '', /externalUrl only/);
    // Subtitle proxy allows enabled trustedLocal addon's own origin, but blocks unregistered local/metadata IPs
    const subOk = await ctx.app.inject({
      method: 'GET',
      url: `/api/subtitles/proxy?url=${encodeURIComponent(`${diagAddon.baseUrl}/en.vtt`)}`,
    });
    assert.equal(subOk.statusCode, 200);
    assert.match(subOk.body, /Trusted local subtitle/);

    const subBlockedLocal = await ctx.app.inject({
      method: 'GET',
      url: `/api/subtitles/proxy?url=${encodeURIComponent('http://127.0.0.1:59999/evil.vtt')}`,
    });
    assert.equal(subBlockedLocal.statusCode, 400);

    const subBlockedImds = await ctx.app.inject({
      method: 'GET',
      url: `/api/subtitles/proxy?url=${encodeURIComponent('http://169.254.169.254/latest/meta-data')}`,
    });
    assert.equal(subBlockedImds.statusCode, 400);
  } finally {
    await cleanup();
    await kitsuAddon.close();
    await diagAddon.close();
    await torrentOnlyAddon.close();
  }
});

test('Phase 9 Security: authHeaders are injected upstream and redacted from GET /api/addons', async () => {
  const SECRET = 'super-secret-addon-token-xyz';
  const authAddon = await startHttpServer((req, res) => {
    if (req.headers['x-addon-token'] !== SECRET) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }
    if (req.url === '/manifest.json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'org.phase9.auth',
          version: '1.0.0',
          name: 'Authenticated Addon',
          description: 'Requires X-Addon-Token',
          resources: ['stream'],
          types: ['movie'],
          idPrefixes: ['tt'],
        })
      );
      return;
    }
    if (req.url === '/stream/movie/tt7654321.json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          streams: [{ name: 'Auth MP4 1080p', url: `${authAddon.baseUrl}/auth.mp4` }],
        })
      );
      return;
    }
    if (req.url === '/en.vtt') {
      res.writeHead(200, { 'content-type': 'text/vtt; charset=utf-8' });
      res.end('WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nTrusted local subtitle\n');
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const { ctx, cleanup } = await createIsolatedApp();
  try {
    // Missing auth fails
    const badRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/addons',
      payload: { manifestUrl: `${authAddon.baseUrl}/manifest.json`, trustedLocal: true },
    });
    assert.equal(badRes.statusCode, 400);

    // Valid auth succeeds
    const goodRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/addons',
      payload: {
        manifestUrl: `${authAddon.baseUrl}/manifest.json`,
        trustedLocal: true,
        authHeaders: { 'X-Addon-Token': SECRET },
      },
    });
    assert.equal(goodRes.statusCode, 200);

    // Listing addons must NOT expose the secret
    const listRes = await ctx.app.inject({ method: 'GET', url: '/api/addons' });
    assert.equal(listRes.statusCode, 200);
    const rawBody = listRes.body;
    assert.equal(rawBody.includes(SECRET), false, 'Secret token must never be returned by GET /api/addons');
    const parsed = listRes.json() as { addons: Array<{ id: string; hasAuth: boolean }> };
    assert.equal(parsed.addons[0]?.hasAuth, true);

    // Stream resolution uses the stored auth header
    const resolved = await ctx.services.sourceResolver.resolve({
      mediaId: 'movie-phase9-auth',
      title: 'Auth Movie',
      imdbId: 'tt7654321',
    });
    assert.equal(resolved.sources.length, 1);
    assert.match(resolved.sources[0]!.variants[0]?.streamUrl ?? '', /auth\.mp4/);
  } finally {
    await cleanup();
    await authAddon.close();
  }
});

test('Phase 9 Performance & Isolation: 1, 5, and 10 concurrent addons with slow & failing providers', async () => {
  const servers: TestAddonServer[] = [];
  try {
    // 8 fast healthy addons, 1 slow (200ms) addon, 1 failing (HTTP 500) addon
    for (let i = 0; i < 10; i++) {
      const idx = i;
      const srv = await startHttpServer((req, res) => {
        if (req.url === '/manifest.json') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              id: `org.phase9.scale.${idx}`,
              version: '1.0.0',
              name: `Scale Addon ${idx}`,
              description: 'Scale test addon',
              resources: ['stream'],
              types: ['movie'],
              idPrefixes: ['tt'],
            })
          );
          return;
        }
        if (req.url?.startsWith('/stream/movie/')) {
          if (idx === 9) {
            res.writeHead(500, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: 'Internal Server Error' }));
            return;
          }
          const respond = () => {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(
              JSON.stringify({
                streams: [
                  {
                    name: `Addon ${idx} 1080p`,
                    url: `http://127.0.0.1:${srv.port}/video-${idx}.mp4`,
                  },
                ],
              })
            );
          };
          if (idx === 8) {
            setTimeout(respond, 200);
          } else {
            respond();
          }
          return;
        }
        res.writeHead(404);
        res.end();
      });
      servers.push(srv);
    }

    const { ctx, cleanup } = await createIsolatedApp();
    try {
      // 1 addon
      await ctx.app.inject({
        method: 'POST',
        url: '/api/addons',
        payload: { manifestUrl: `${servers[0]!.baseUrl}/manifest.json`, trustedLocal: true },
      });
      const t1Start = Date.now();
      const r1 = await ctx.services.sourceResolver.resolve({
        mediaId: 'scale-1',
        title: 'Phase9ScaleUniqueTitle001',
        imdbId: 'tt1000001',
      });
      const t1Ms = Date.now() - t1Start;
      assert.equal(r1.sources.filter((s) => s.providerId.startsWith('addon:')).length, 1);

      // 5 addons (indices 1..4)
      for (let i = 1; i < 5; i++) {
        await ctx.app.inject({
          method: 'POST',
          url: '/api/addons',
          payload: { manifestUrl: `${servers[i]!.baseUrl}/manifest.json`, trustedLocal: true },
        });
      }
      const t5Start = Date.now();
      const r5 = await ctx.services.sourceResolver.resolve({
        mediaId: 'scale-5',
        title: 'Phase9ScaleUniqueTitle005',
        imdbId: 'tt1000005',
      });
      const t5Ms = Date.now() - t5Start;
      assert.equal(r5.sources.filter((s) => s.providerId.startsWith('addon:')).length, 5);

      // 10 addons (indices 5..9, where 8 is 200ms slow and 9 returns HTTP 500)
      for (let i = 5; i < 10; i++) {
        await ctx.app.inject({
          method: 'POST',
          url: '/api/addons',
          payload: { manifestUrl: `${servers[i]!.baseUrl}/manifest.json`, trustedLocal: true },
        });
      }
      const t10ColdStart = Date.now();
      const r10Cold = await ctx.services.sourceResolver.resolve({
        mediaId: 'scale-10',
        title: 'Phase9ScaleUniqueTitle010',
        imdbId: 'tt1000010',
      });
      const t10ColdMs = Date.now() - t10ColdStart;

      // 9 healthy addons + 1 failed addon isolated
      assert.equal(r10Cold.sources.filter((s) => s.providerId.startsWith('addon:')).length, 9);
      const failedDiag = r10Cold.diagnostics.find((d) => d.providerName === 'Scale Addon 9');
      assert.ok(failedDiag, 'Expected diagnostic for failing addon');
      assert.equal(failedDiag.available, false);
      assert.match(failedDiag.failureReason ?? '', /500/);

      // Cached run for 10 addons
      const t10WarmStart = Date.now();
      const r10Warm = await ctx.services.sourceResolver.resolve({
        mediaId: 'scale-10',
        title: 'Phase9ScaleUniqueTitle010',
        imdbId: 'tt1000010',
      });
      const t10WarmMs = Date.now() - t10WarmStart;
      assert.equal(r10Warm.sources.filter((s) => s.providerId.startsWith('addon:')).length, 9);

      console.log(
        `[Phase 9 Scale] 1 addon: ${t1Ms}ms | 5 addons: ${t5Ms}ms | 10 addons cold (incl 200ms slow + 500 fail): ${t10ColdMs}ms | 10 addons cached: ${t10WarmMs}ms`
      );
    } finally {
      await cleanup();
    }
  } finally {
    await Promise.all(servers.map((s) => s.close()));
  }
});
