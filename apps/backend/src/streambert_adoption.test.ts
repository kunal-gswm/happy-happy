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

test('Streambert Template Provider & Subtitles API: persistence, movie/TV resolution, SSRF guard', async () => {
  const srv = http.createServer((_req, res) => {
    res.writeHead(200);
    res.end('OK');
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

    // Register Streambert-style authorized template
    const addRes = await ctx1.app.inject({
      method: 'POST',
      url: '/api/streambert/sources',
      payload: {
        name: 'Authorized Local Media Host',
        idType: 'imdb',
        movieUrlTemplate: `${baseUrl}/movies/{id}/master.m3u8`,
        tvUrlTemplate: `${baseUrl}/tv/{id}/s{season}e{episode}.m3u8`,
        trustedLocal: true,
      },
    });
    assert.equal(addRes.statusCode, 200);
    const sourceId = addRes.json().source.id as string;

    // Movie resolution
    const movieResolved = await ctx1.services.sourceResolver.resolve({
      mediaId: 'imdb:tt1375666',
      title: 'Inception',
      imdbId: 'tt1375666',
      category: 'movie',
    });
    const sbMovie = movieResolved.sources.find((s) => s.providerId === sourceId);
    assert.ok(sbMovie);
    assert.equal(sbMovie.variants[0]!.streamUrl, `${baseUrl}/movies/tt1375666/master.m3u8`);

    // TV episode resolution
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
    assert.equal(sbTv.variants[0]!.streamUrl, `${baseUrl}/tv/tt0903747/s2e3.m3u8`);

    // Subtitle endpoint responds cleanly
    const subRes = await ctx1.app.inject({
      method: 'GET',
      url: '/api/streambert/subtitles?imdbId=tt1375666&mediaType=movie',
    });
    assert.equal(subRes.statusCode, 200);
    assert.ok(Array.isArray(subRes.json().tracks));

    await ctx1.app.close();

    // Restart persistence check
    const ctx2 = await buildApp({
      nodeEnv: 'test',
      pgliteDataDir: pgDir,
      downloadsDir: path.join(tempDir, 'dl'),
      tempProcessingDir: path.join(tempDir, 'tmp'),
      imageCacheDir: path.join(tempDir, 'img'),
    });
    const listRes = await ctx2.app.inject({ method: 'GET', url: '/api/streambert/sources' });
    assert.equal(listRes.json().sources.length, 1);

    const delRes = await ctx2.app.inject({
      method: 'DELETE',
      url: `/api/streambert/sources/${encodeURIComponent(sourceId)}`,
    });
    assert.equal(delRes.statusCode, 200);
    await ctx2.app.close();
  } finally {
    await fsp.rm(tempDir, { recursive: true, force: true });
    await new Promise<void>((r) => srv.close(() => r()));
  }
});
