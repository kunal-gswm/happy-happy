import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from './server.js';
import {
  extractFirstSubtitleFromZip,
  extractSubtitleLang,
} from './providers/streambert/StreambertSubtitleService.js';
import {
  applyEpisodeMapping,
  buildEpisodeGroupMap,
} from './providers/streambert/StreambertEpisodeMapper.js';

function createStoredZipBuffer(fileName: string, content: string): Buffer {
  const nameBuf = Buffer.from(fileName, 'utf8');
  const dataBuf = Buffer.from(content, 'utf8');
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0); // local file header signature
  header.writeUInt16LE(20, 4); // version
  header.writeUInt16LE(0, 8); // compression = 0 (stored)
  header.writeUInt32LE(dataBuf.length, 18); // compressed size
  header.writeUInt32LE(dataBuf.length, 22); // uncompressed size
  header.writeUInt16LE(nameBuf.length, 26); // file name len
  header.writeUInt16LE(0, 28); // extra len
  return Buffer.concat([header, nameBuf, dataBuf]);
}

test('Streambert Subtitle ZIP extractor & language parser', () => {
  const srt = '1\n00:00:01,000 --> 00:00:03,000\nHello Streambert\n';
  const zip = createStoredZipBuffer('Inception.2010.en.srt', srt);
  const extracted = extractFirstSubtitleFromZip(zip);
  assert.ok(extracted);
  assert.equal(extracted.name, 'Inception.2010.en.srt');
  assert.equal(extracted.data.toString('utf8'), srt);

  assert.equal(extractSubtitleLang('https://example.com/subs/movie.en.vtt'), 'en');
  assert.equal(extractSubtitleLang('https://example.com/dl?lang=fr'), 'fr');
});

test('Streambert EpisodeGroupMapper maps TMDB numbering to streaming order', () => {
  const groupMap = buildEpisodeGroupMap({
    groups: [
      {
        order: 1,
        episodes: [
          { order: 1, season_number: 1, episode_number: 1 },
          { order: 2, season_number: 1, episode_number: 2 },
        ],
      },
      {
        order: 2,
        episodes: [{ order: 1, season_number: 1, episode_number: 10 }],
      },
    ],
  });

  assert.deepEqual(applyEpisodeMapping(1, 10, groupMap), { season: 2, episode: 1 });
  assert.deepEqual(applyEpisodeMapping(3, 1, groupMap), { season: 3, episode: 1 });
});

test('Streambert Template Provider & Subtitles API: probing, JSON manifest, HTML embed rejection, headers, enable/disable, persistence', async () => {
  let lastSeenHeader: string | undefined;
  const srv = http.createServer((req, res) => {
    lastSeenHeader = req.headers['x-streambert-token'] as string | undefined;
    const url = req.url || '/';
    if (url.endsWith('.m3u8')) {
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
      res.end('#EXTM3U\n#EXT-X-VERSION:3\n');
      return;
    }
    if (url.startsWith('/json/')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          sources: [
            {
              url: '/media/sample-1080p.mp4',
              format: 'mp4',
              quality: '1080p',
              label: '1080p MP4',
            },
          ],
          subtitles: [
            {
              id: 'en-1',
              language: 'en',
              label: 'English',
              format: 'vtt',
              url: '/subs/en.vtt',
            },
          ],
        })
      );
      return;
    }
    if (url.startsWith('/media/')) {
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': '12' });
      res.end(req.method === 'HEAD' ? undefined : 'FAKE_MP4_DATA');
      return;
    }
    if (url.startsWith('/embed/')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><body><iframe src="https://example.invalid/player"></iframe></body></html>');
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const addr = srv.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'hh-sb-adopt-'));
  const pgDir = path.join(tempDir, 'pglite');
  try {
    const ctx1 = await buildApp({
      nodeEnv: 'test',
      pgliteDataDir: pgDir,
      downloadsDir: path.join(tempDir, 'dl'),
      tempProcessingDir: path.join(tempDir, 'tmp'),
      imageCacheDir: path.join(tempDir, 'img'),
    });

    // 1. Register HLS/JSON Streambert-style authorized provider with playbackHeaders (redacted from GET)
    const addRes = await ctx1.app.inject({
      method: 'POST',
      url: '/api/streambert/sources',
      payload: {
        name: 'Authorized Local Media Host',
        idType: 'imdb',
        movieUrlTemplate: `${baseUrl}/movies/{id}/master.m3u8`,
        tvUrlTemplate: `${baseUrl}/json/tv/{id}/s{season}e{episode}`,
        trustedLocal: true,
        playbackHeaders: { 'x-streambert-token': 'secret-token-123' },
      },
    });
    assert.equal(addRes.statusCode, 200);
    assert.equal(addRes.json().source.hasPlaybackHeaders, true);
    assert.equal(addRes.json().source.playbackHeaders, undefined);
    const sourceId = addRes.json().source.id as string;

    // 2. Movie resolution (verifies HLS Content-Type and passes secret header)
    const movieResolved = await ctx1.services.sourceResolver.resolve({
      mediaId: 'imdb:tt1375666',
      title: 'Inception',
      imdbId: 'tt1375666',
      category: 'movie',
    });
    const sbMovie = movieResolved.sources.find((s) => s.providerId === sourceId);
    assert.ok(sbMovie);
    assert.equal(sbMovie.variants[0]!.format, 'hls');
    assert.equal(sbMovie.variants[0]!.streamUrl, `${baseUrl}/movies/tt1375666/master.m3u8`);
    assert.equal(lastSeenHeader, 'secret-token-123');

    // 3. TV episode resolution (parses JSON manifest variants + subtitles)
    const tvResolved = await ctx1.services.sourceResolver.resolve({
      mediaId: 'imdb:tt0903747',
      title: 'Breaking Bad',
      imdbId: 'tt0903747',
      seasonNumber: 2,
      episodeNumber: 3,
      category: 'series',
    });
    const sbTv = tvResolved.sources.find((s) => s.providerId === sourceId);
    assert.ok(sbTv);
    assert.equal(sbTv.variants[0]!.format, 'mp4');
    assert.equal(sbTv.variants[0]!.resolution, '1080p');
    assert.equal(sbTv.variants[0]!.streamUrl, `${baseUrl}/media/sample-1080p.mp4`);
    assert.equal(sbTv.subtitles.length, 1);

    // 4. Create playback session and verify secret playbackHeaders are injected server-side into proxy
    lastSeenHeader = undefined;
    const sessRes = await ctx1.app.inject({
      method: 'POST',
      url: '/api/streaming/sessions',
      payload: {
        mediaId: 'imdb:tt0903747',
        episodeId: 's2e3',
        title: 'Breaking Bad S02E03',
        providerId: sourceId,
        providerName: sbTv.providerName,
        variantId: sbTv.variants[0]!.id,
        format: sbTv.variants[0]!.format,
        resolution: sbTv.variants[0]!.resolution,
        streamUrl: sbTv.variants[0]!.streamUrl,
        subtitles: sbTv.subtitles,
      },
    });
    assert.equal(sessRes.statusCode, 200);
    const session = sessRes.json().session;
    assert.equal(session.mode, 'native');
    const proxyRes = await ctx1.app.inject({ method: 'GET', url: session.playbackUrl });
    assert.equal(proxyRes.statusCode, 200);
    assert.equal(lastSeenHeader, 'secret-token-123');

    // 5. Register an HTML embed-only source and verify it is honestly rejected (not faked as playable)
    const embedRes = await ctx1.app.inject({
      method: 'POST',
      url: '/api/streambert/sources',
      payload: {
        name: 'HTML Embed Only',
        idType: 'imdb',
        movieOnly: true,
        movieUrlTemplate: `${baseUrl}/embed/{id}`,
        tvUrlTemplate: '',
        trustedLocal: true,
      },
    });
    const embedId = embedRes.json().source.id as string;
    const embedCheck = await ctx1.services.sourceResolver.resolve({
      mediaId: 'imdb:tt0133093',
      title: 'The Matrix',
      imdbId: 'tt0133093',
      category: 'movie',
    });
    const embedDiag = embedCheck.diagnostics.find((d) => d.providerId === embedId);
    assert.ok(embedDiag);
    assert.equal(embedDiag.available, false);
    assert.equal(embedDiag.status, 'rejected');
    assert.match(embedDiag.failureReason || '', /HTML embed page/i);

    // 6. Enable/disable toggle via PATCH /api/streambert/sources/:id
    const disableRes = await ctx1.app.inject({
      method: 'PATCH',
      url: `/api/streambert/sources/${encodeURIComponent(sourceId)}`,
      payload: { enabled: false },
    });
    assert.equal(disableRes.statusCode, 200);
    assert.equal(disableRes.json().enabled, false);

    // Subtitle endpoint responds cleanly
    const subRes = await ctx1.app.inject({
      method: 'GET',
      url: '/api/streambert/subtitles?imdbId=tt1375666&mediaType=movie',
    });
    assert.equal(subRes.statusCode, 200);
    assert.ok(Array.isArray(subRes.json().tracks));

    await ctx1.app.close();

    // 7. Restart persistence check (including disabled state & header redaction)
    const ctx2 = await buildApp({
      nodeEnv: 'test',
      pgliteDataDir: pgDir,
      downloadsDir: path.join(tempDir, 'dl'),
      tempProcessingDir: path.join(tempDir, 'tmp'),
      imageCacheDir: path.join(tempDir, 'img'),
    });
    const listRes = await ctx2.app.inject({ method: 'GET', url: '/api/streambert/sources' });
    assert.equal(listRes.json().sources.length, 2);
    const persistedMain = listRes.json().sources.find((s: { id: string }) => s.id === sourceId);
    assert.equal(persistedMain.enabled, false);
    assert.equal(persistedMain.playbackHeaders, undefined);
    assert.equal(persistedMain.hasPlaybackHeaders, true);

    await ctx2.app.inject({ method: 'DELETE', url: `/api/streambert/sources/${encodeURIComponent(sourceId)}` });
    await ctx2.app.inject({ method: 'DELETE', url: `/api/streambert/sources/${encodeURIComponent(embedId)}` });
    await ctx2.app.close();
  } finally {
    await fsp.rm(tempDir, { recursive: true, force: true });
    await new Promise<void>((r) => srv.close(() => r()));
  }
});
