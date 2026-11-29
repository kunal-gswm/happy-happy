import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from './server.js';
import type { IStreamingProvider } from './providers/streaming/StreamingProvider.js';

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
  const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'hh-stream-eng-'));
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

test('Streaming Engine: registration, init/shutdown, retry, timeout isolation, movie & TV resolution', async () => {
  const { ctx, cleanup } = await createIsolatedApp();
  let initialized = false;
  let shutDown = false;
  let flakyAttempts = 0;

  try {
    const flakyProvider: IStreamingProvider = {
      id: 'stream:flaky',
      name: 'Flaky Authorized Provider',
      type: 'custom',
      enabled: true,
      priority: 95,
      timeoutMs: 1000,
      maxRetries: 1,
      trustedLocal: true,
      async init() {
        initialized = true;
      },
      async shutdown() {
        shutDown = true;
      },
      async healthCheck() {
        return { healthy: true, latencyMs: 5 };
      },
      async resolveMovie(query) {
        flakyAttempts += 1;
        if (flakyAttempts === 1) throw new Error('Transient upstream glitch');
        return {
          sources: [
            {
              id: 'src-flaky-movie',
              providerId: 'stream:flaky',
              providerName: 'Flaky Authorized Provider',
              providerType: 'custom',
              title: query.title,
              matchedTitle: query.title,
              matchConfidence: 1,
              licenseType: 'authorized',
              variants: [
                {
                  id: 'var-1080',
                  label: '1080p HLS',
                  resolution: '1080p',
                  format: 'hls',
                  streamUrl: 'https://cdn.example.com/movie/master.m3u8',
                  isDownloadable: false,
                  supportsRange: false,
                  requiresTranscode: false,
                },
              ],
              subtitles: [],
              audioTracks: [],
              lastValidatedAt: new Date().toISOString(),
              available: true,
              isVlcCompatible: true,
            },
          ],
          diagnostic: {
            providerId: 'stream:flaky',
            providerName: 'Flaky Authorized Provider',
            available: true,
            lastValidation: new Date().toISOString(),
            latencyMs: 10,
          },
        };
      },
      async resolveEpisode(query) {
        return {
          sources: [
            {
              id: 'src-flaky-ep',
              providerId: 'stream:flaky',
              providerName: 'Flaky Authorized Provider',
              providerType: 'custom',
              title: `${query.title} S${query.seasonNumber}E${query.episodeNumber}`,
              matchedTitle: query.title,
              matchConfidence: 1,
              licenseType: 'authorized',
              variants: [
                {
                  id: 'var-ep-720',
                  label: '720p MP4',
                  resolution: '720p',
                  format: 'mp4',
                  streamUrl: 'https://cdn.example.com/tv/ep1.mp4',
                  isDownloadable: true,
                  supportsRange: true,
                  requiresTranscode: false,
                },
              ],
              subtitles: [],
              audioTracks: [],
              lastValidatedAt: new Date().toISOString(),
              available: true,
              isVlcCompatible: true,
            },
          ],
          diagnostic: {
            providerId: 'stream:flaky',
            providerName: 'Flaky Authorized Provider',
            available: true,
            lastValidation: new Date().toISOString(),
            latencyMs: 8,
          },
        };
      },
    };

    const timeoutProvider: IStreamingProvider = {
      id: 'stream:slow',
      name: 'Hung Provider',
      type: 'custom',
      enabled: true,
      priority: 50,
      timeoutMs: 120,
      maxRetries: 0,
      trustedLocal: false,
      async healthCheck() {
        return { healthy: false, latencyMs: 120, message: 'Timeout' };
      },
      async resolveMovie() {
        await new Promise((r) => setTimeout(r, 500));
        return {
          sources: [],
          diagnostic: {
            providerId: 'stream:slow',
            providerName: 'Hung Provider',
            available: false,
            lastValidation: new Date().toISOString(),
          },
        };
      },
      async resolveEpisode() {
        return this.resolveMovie({} as never);
      },
    };

    // Disable built-in internet-archive for deterministic fast test
    await ctx.services.providerRegistry.setProviderEnabled('internet-archive', false);

    ctx.services.streamingRegistry.register(flakyProvider);
    ctx.services.streamingRegistry.register(timeoutProvider);
    await ctx.services.streamingRegistry.initAll();
    assert.equal(initialized, true);

    // 1) Movie resolution retries transient error and isolates hung provider
    const movieRes = await ctx.services.streamingResolver.resolve({
      mediaId: 'tmdb:movie:1',
      title: 'Test Movie',
    });
    assert.equal(flakyAttempts, 2);
    assert.equal(movieRes.sources.length, 1);
    assert.equal(movieRes.sources[0]!.variants[0]!.resolution, '1080p');
    const slowDiag = movieRes.diagnostics.find((d) => d.providerId === 'stream:slow');
    assert.ok(slowDiag);
    assert.equal(slowDiag.available, false);
    assert.match(slowDiag.failureReason ?? '', /timed out/i);

    // 2) TV episode resolution
    const epRes = await ctx.services.streamingResolver.resolve({
      mediaId: 'tmdb:tv:10',
      title: 'Test Series',
      seasonNumber: 2,
      episodeNumber: 5,
    });
    assert.equal(epRes.sources.length, 1);
    assert.match(epRes.sources[0]!.title, /S2E5/);

    // 3) Health endpoint reports providers
    const healthRes = await ctx.app.inject({ method: 'GET', url: '/api/streaming/health' });
    assert.equal(healthRes.statusCode, 200);
    assert.ok(healthRes.json().providers.length >= 2);

    await ctx.services.streamingRegistry.shutdownAll();
    assert.equal(shutDown, true);
  } finally {
    await cleanup();
  }
});

test('Streaming Engine Sessions: header redaction, HLS proxy rewriting, SSRF block, embed mode, and cleanup', async () => {
  const SECRET_HEADER = 'Bearer streaming-secret-999';
  const srv = await startServer((req, res) => {
    if (req.headers.authorization !== SECRET_HEADER) {
      res.writeHead(401);
      res.end('Unauthorized');
      return;
    }
    if (req.url === '/master.m3u8') {
      res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
      res.end('#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:2.0,\n/seg0.ts\n#EXT-X-ENDLIST\n');
      return;
    }
    if (req.url === '/seg0.ts') {
      res.writeHead(200, { 'content-type': 'video/mp2t' });
      res.end(Buffer.from('TS_BYTES'));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const { ctx, cleanup } = await createIsolatedApp();
  try {
    // 1) SSRF block when trustedLocal=false
    await assert.rejects(
      () =>
        ctx.services.streamingPlayback.createPlaybackSession({
          mediaId: 'm1',
          title: 'Local Test',
          providerId: 'p1',
          providerName: 'P1',
          variantId: 'v1',
          format: 'hls',
          resolution: '1080p',
          streamUrl: `${srv.baseUrl}/master.m3u8`,
          trustedLocal: false,
        }),
      /private IP/i
    );

    // 2) Create trustedLocal session with secret playbackHeaders
    const session = await ctx.services.streamingPlayback.createPlaybackSession({
      mediaId: 'm1',
      title: 'HLS Session Movie',
      providerId: 'p1',
      providerName: 'P1',
      variantId: 'v1',
      format: 'hls',
      resolution: '1080p',
      streamUrl: `${srv.baseUrl}/master.m3u8`,
      playbackHeaders: { Authorization: SECRET_HEADER },
      trustedLocal: true,
      subtitles: [
        { id: 's1', language: 'en', label: 'English', format: 'vtt', url: `${srv.baseUrl}/en.vtt` },
      ],
    });

    // Secret header must NOT appear in PublicStreamingSession
    assert.equal(JSON.stringify(session).includes(SECRET_HEADER), false);
    assert.equal(session.mode, 'native');
    assert.match(session.playbackUrl, /\/api\/streaming\/sessions\/sess_/);
    assert.match(session.subtitles[0]!.url, /^\/api\/subtitles\/proxy\?url=/);

    // 3) Proxy serves rewritten HLS manifest and injects Authorization header upstream
    const m3u8Res = await ctx.app.inject({ method: 'GET', url: session.playbackUrl });
    assert.equal(m3u8Res.statusCode, 200);
    assert.match(m3u8Res.body, /\/api\/streaming\/sessions\/sess_.*\/stream\?url=/);

    // Extract rewritten segment URL and fetch it
    const segLine = m3u8Res.body.split('\n').find((l) => l.startsWith('/api/streaming/'))!;
    const segRes = await ctx.app.inject({ method: 'GET', url: segLine });
    assert.equal(segRes.statusCode, 200);
    assert.equal(segRes.body, 'TS_BYTES');

    // 4) Embed mode classification
    const embedRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/streaming/sessions',
      payload: {
        mediaId: 'm2',
        title: 'External Embed',
        providerId: 'p2',
        providerName: 'External',
        variantId: 'v2',
        format: 'other',
        resolution: 'original',
        streamUrl: 'https://example.org/embed/123',
      },
    });
    assert.equal(embedRes.statusCode, 200);
    assert.equal(embedRes.json().session.mode, 'embed');

    // 5) Session cleanup
    const delRes = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/streaming/sessions/${encodeURIComponent(session.id)}`,
    });
    assert.equal(delRes.json().ok, true);
    const afterDel = await ctx.app.inject({ method: 'GET', url: session.playbackUrl });
    assert.equal(afterDel.statusCode, 400);
  } finally {
    await cleanup();
    await srv.close();
  }
});
