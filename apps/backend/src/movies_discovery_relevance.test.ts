import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { deduplicateMediaResults, resolvePosterUrl } from '@happy-happy/shared';
import { buildApp } from './server.js';

async function createIsolatedApp() {
  const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'hh-movies-rel-'));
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

test('Movies Discovery & Search Relevance: Dishoom, Drishyam, empty search, and Home feeds', async () => {
  const { ctx, cleanup } = await createIsolatedApp();
  try {
    // 1) Empty search must NOT return unrelated search results
    const emptyRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/search?query=&category=movie',
    });
    assert.equal(emptyRes.statusCode, 200);
    assert.equal(emptyRes.json().items.length, 0);

    // 2) Searching Dishoom must NEVER return Dishoom Dishoom Diabetes or random Archive uploads
    const dishoomRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/search?query=Dishoom&category=movie',
    });
    assert.equal(dishoomRes.statusCode, 200);
    const dishoomItems = dishoomRes.json().items as Array<{ title: string; providerOrigin: string; category: string }>;
    assert.equal(
      dishoomItems.some((i) => /diabetes/i.test(i.title) || i.providerOrigin === 'archive'),
      false,
      'Dishoom search must not include unrelated Internet Archive uploads'
    );
    assert.equal(dishoomItems.every((i) => i.category === 'movie'), true);

    // 3) Searching Drishyam returns relevant movie results, no random Archive uploads
    const drishyamRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/search?query=Drishyam&category=movie',
    });
    assert.equal(drishyamRes.statusCode, 200);
    const drishyamItems = drishyamRes.json().items as Array<{ title: string; providerOrigin: string }>;
    assert.equal(
      drishyamItems.some((i) => i.providerOrigin === 'archive'),
      false
    );

    // 4) Curated Home / Movies Discovery feed (trendingMovies) must not be arbitrary Archive filler
    const homeRes = await ctx.app.inject({ method: 'GET', url: '/api/discover/home' });
    assert.equal(homeRes.statusCode, 200);
    const trendingMovies = homeRes.json().trendingMovies as Array<{ title: string; providerOrigin: string }>;
    if (trendingMovies.length > 0) {
      assert.equal(
        trendingMovies.some((m) => m.providerOrigin === 'archive'),
        false,
        'trendingMovies should use curated TMDB/Cinemeta movies rather than arbitrary Archive uploads'
      );
    }

    // 5) Pagination preserves active query & relevance
    const p1 = await ctx.app.inject({
      method: 'GET',
      url: '/api/search?query=Matrix&category=movie&page=1&limit=3',
    });
    const p2 = await ctx.app.inject({
      method: 'GET',
      url: '/api/search?query=Matrix&category=movie&page=2&limit=3',
    });
    assert.equal(p1.statusCode, 200);
    assert.equal(p2.statusCode, 200);
    const ids1 = new Set((p1.json().items as Array<{ id: string }>).map((x) => x.id));
    for (const item of p2.json().items as Array<{ id: string }>) {
      assert.equal(ids1.has(item.id), false, 'Page 2 must not duplicate Page 1 items');
    }
  } finally {
    await cleanup();
  }
});

test('Movies Discovery: deduplication, movie/TV separation, and fallback artwork', () => {
  const deduped = deduplicateMediaResults([
    {
      id: 'imdb:tt0133093',
      title: 'The Matrix',
      category: 'movie',
      releaseYear: 1999,
      genres: ['Action'],
      externalIds: { imdbId: 'tt0133093' },
      artwork: { posterW500: 'https://example.com/matrix.jpg' },
      providerOrigin: 'imdb',
      hasPlayableSource: false,
      availabilityStatus: 'unavailable',
    },
    {
      id: 'tmdb:movie:603',
      title: 'The Matrix',
      category: 'movie',
      releaseYear: 1999,
      genres: ['Action', 'Sci-Fi'],
      externalIds: { imdbId: 'tt0133093', tmdbId: 603 },
      artwork: { posterOriginal: 'https://image.tmdb.org/t/p/original/matrix.jpg' },
      providerOrigin: 'tmdb',
      hasPlayableSource: false,
      availabilityStatus: 'unavailable',
    },
    {
      id: 'tvmaze:999',
      title: 'The Matrix',
      category: 'series',
      releaseYear: 1999,
      genres: ['Sci-Fi'],
      externalIds: {},
      artwork: {},
      providerOrigin: 'tvmaze',
      hasPlayableSource: false,
      availabilityStatus: 'unavailable',
    },
  ]);

  assert.equal(deduped.length, 2, 'Same movie deduped; movie and series kept separate');
  const fallback = resolvePosterUrl(undefined, 'Fallback Movie');
  assert.ok(fallback.startsWith('data:image/svg+xml'));
});
