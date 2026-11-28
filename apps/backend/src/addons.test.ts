import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from './server.js';

describe('Streaming Addons (Stremio/Streambert-Compatible) Suite', async () => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'hh-addons-'));
  const pgDir = path.join(tmpRoot, 'pglite');

  // Controlled local HTTP addon server
  let addonMode: 'ok' | 'bad_manifest' | 'empty' | 'timeout' | 'error500' = 'ok';
  const server = http.createServer((req, res) => {
    if (addonMode === 'timeout') {
      // Never respond
      return;
    }
    if (addonMode === 'error500') {
      res.writeHead(500);
      res.end('Internal Error');
      return;
    }

    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/manifest.json') {
      if (addonMode === 'bad_manifest') {
        res.end(JSON.stringify({ name: 'Broken Addon' }));
        return;
      }
      res.end(
        JSON.stringify({
          id: 'org.happyhappy.testaddon',
          name: 'Test Self-Hosted Addon',
          version: '1.2.0',
          resources: ['stream', 'subtitles'],
          types: ['movie', 'series'],
          idPrefixes: ['tt'],
        })
      );
      return;
    }

    if (req.url === '/stream/movie/tt3417422.json') {
      if (addonMode === 'empty') {
        res.end(JSON.stringify({ streams: [] }));
        return;
      }
      res.end(
        JSON.stringify({
          streams: [
            {
              name: 'SelfHosted 1080p',
              title: 'Drishyam 1080p MP4',
              url: 'https://cdn.example.com/drishyam-1080p.mp4',
              subtitles: [{ url: 'https://cdn.example.com/en.vtt', lang: 'en' }],
            },
            // Duplicate URL should be deduplicated
            {
              name: 'Duplicate 1080p',
              url: 'https://cdn.example.com/drishyam-1080p.mp4',
            },
            // Unsafe / unsupported schemes must be dropped
            { name: 'Unsafe JS', url: 'javascript:alert(1)' },
            { name: 'Magnet', url: 'magnet:?xt=urn:btih:123456' },
            // Private IP stream URL must be dropped when trustedLocal=true? Wait: trustedLocal allows private host,
            // so we also test SSRF below with trustedLocal=false!
          ],
        })
      );
      return;
    }

    if (req.url === '/stream/series/tt0903747%3A1%3A1.json' || req.url === '/stream/series/tt0903747:1:1.json') {
      res.end(
        JSON.stringify({
          streams: [
            {
              name: 'HLS 720p',
              title: 'Pilot 720p HLS',
              url: 'https://cdn.example.com/pilot.m3u8',
            },
          ],
        })
      );
      return;
    }

    if (req.url?.startsWith('/subtitles/')) {
      res.end(
        JSON.stringify({
          subtitles: [{ url: 'https://cdn.example.com/sub-hi.srt', lang: 'hi' }],
        })
      );
      return;
    }

    res.writeHead(404);
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const manifestUrl = `http://127.0.0.1:${port}/manifest.json`;

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  });

  it('SSRF guard blocks loopback addon URL unless trustedLocal=true', async () => {
    const ctx = await buildApp({
      nodeEnv: 'test',
      pgliteDataDir: 'memory://',
      downloadsDir: path.join(tmpRoot, 'dl1'),
      tempProcessingDir: path.join(tmpRoot, 'tmp1'),
      imageCacheDir: path.join(tmpRoot, 'img1'),
    });

    const blocked = await ctx.app.inject({
      method: 'POST',
      url: '/api/addons',
      payload: { manifestUrl, trustedLocal: false },
    });
    assert.equal(blocked.statusCode, 400);
    assert.ok(blocked.json().error.includes('blocked'));

    await ctx.app.close();
    await ctx.dbContext.close();
  });

  it('Rejects invalid manifest schema cleanly', async () => {
    const ctx = await buildApp({
      nodeEnv: 'test',
      pgliteDataDir: 'memory://',
      downloadsDir: path.join(tmpRoot, 'dl2'),
      tempProcessingDir: path.join(tmpRoot, 'tmp2'),
      imageCacheDir: path.join(tmpRoot, 'img2'),
    });

    addonMode = 'bad_manifest';
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/addons',
      payload: { manifestUrl, trustedLocal: true },
    });
    assert.equal(res.statusCode, 400);
    assert.ok(res.json().error.includes('Invalid addon manifest'));
    addonMode = 'ok';

    await ctx.app.close();
    await ctx.dbContext.close();
  });

  it('Registers addon, resolves movie & series streams, deduplicates, parses subtitles, and persists across restart', async () => {
    const ctx1 = await buildApp({
      nodeEnv: 'test',
      pgliteDataDir: pgDir,
      downloadsDir: path.join(tmpRoot, 'dl3'),
      tempProcessingDir: path.join(tmpRoot, 'tmp3'),
      imageCacheDir: path.join(tmpRoot, 'img3'),
    });

    const addRes = await ctx1.app.inject({
      method: 'POST',
      url: '/api/addons',
      payload: { manifestUrl, trustedLocal: true },
    });
    assert.equal(addRes.statusCode, 200);
    const addonId = addRes.json().addon.id as string;

    // Test movie stream resolution
    const movieSources = await ctx1.services.sourceResolver.resolve({
      mediaId: 'imdb:tt3417422',
      title: 'Drishyam',
      imdbId: 'tt3417422',
    });
    const addonSrc = movieSources.sources.find((s) => s.providerId === addonId);
    assert.ok(addonSrc);
    // Duplicate URL + javascript: + magnet: were dropped -> only 1 valid variant
    assert.equal(addonSrc.variants.length, 1);
    assert.equal(addonSrc.variants[0].resolution, '1080p');
    assert.equal(addonSrc.variants[0].format, 'mp4');
    // Inline + /subtitles/ resource merged (en + hi)
    assert.equal(addonSrc.subtitles.length, 2);

    // Test series episode stream resolution (HLS)
    const seriesSources = await ctx1.services.sourceResolver.resolve({
      mediaId: 'tvmaze:169',
      title: 'Breaking Bad',
      imdbId: 'tt0903747',
      seasonNumber: 1,
      episodeNumber: 1,
    });
    const epSrc = seriesSources.sources.find((s) => s.providerId === addonId);
    assert.ok(epSrc);
    assert.equal(epSrc.variants[0].format, 'hls');
    assert.equal(epSrc.variants[0].resolution, '720p');

    // Test connectivity & empty stream handling
    const testOk = await ctx1.app.inject({ method: 'POST', url: `/api/addons/${encodeURIComponent(addonId)}/test` });
    assert.equal(testOk.statusCode, 200);
    assert.equal(testOk.json().ok, true);

    await ctx1.app.close();
    await ctx1.dbContext.close();

    // Restart and verify persistence
    const ctx2 = await buildApp({
      nodeEnv: 'test',
      pgliteDataDir: pgDir,
      downloadsDir: path.join(tmpRoot, 'dl3'),
      tempProcessingDir: path.join(tmpRoot, 'tmp3'),
      imageCacheDir: path.join(tmpRoot, 'img3'),
    });
    const listed = (await ctx2.app.inject({ method: 'GET', url: '/api/addons' })).json().addons;
    assert.equal(listed.length, 1);
    assert.equal(listed[0].id, addonId);

    // Verify HTTP 500 provider failure is isolated
    addonMode = 'error500';
    ctx2.services.addonRegistry.streamService.clearCache();
    const failRes = await ctx2.services.sourceResolver.resolve({
      mediaId: 'imdb:tt3417422',
      title: 'Drishyam',
      imdbId: 'tt3417422',
    });
    const failDiag = failRes.diagnostics.find((d) => d.providerId === addonId);
    assert.equal(failDiag?.available, false);
    assert.ok(failDiag?.failureReason?.includes('500'));
    addonMode = 'ok';

    await ctx2.app.close();
    await ctx2.dbContext.close();
  });
});
