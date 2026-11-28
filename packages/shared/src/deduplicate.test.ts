import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { deduplicateMediaResults, isReleaseStyleTitle } from './deduplicate.js';
import { resolvePosterUrl } from './posterResolver.js';
import type { MediaSummary } from './types.js';

const baseItem = (overrides: Partial<MediaSummary>): MediaSummary => ({
  id: 'id-1',
  title: 'Drishyam',
  category: 'movie',
  genres: [],
  externalIds: {},
  artwork: {},
  providerOrigin: 'imdb',
  ...overrides,
});

describe('deduplicateMediaResults', () => {
  it('deduplicates same movie across TMDB and IMDb by imdbId', () => {
    const res = deduplicateMediaResults([
      baseItem({ id: 'imdb:tt3417422', providerOrigin: 'imdb', externalIds: { imdbId: 'tt3417422' }, releaseYear: 2013 }),
      baseItem({ id: 'tmdb:movie:244149', providerOrigin: 'tmdb', externalIds: { tmdbId: 244149, imdbId: 'tt3417422' }, releaseYear: 2013 }),
    ]);
    assert.equal(res.length, 1);
    assert.equal(res[0].providerOrigin, 'tmdb');
    assert.deepEqual(res[0].sourceProviders?.sort(), ['imdb', 'tmdb']);
  });

  it('never merges same title with different release years (Drishyam 2013 vs 2015)', () => {
    const res = deduplicateMediaResults([
      baseItem({ id: 'imdb:tt3417422', releaseYear: 2013, externalIds: { imdbId: 'tt3417422' } }),
      baseItem({ id: 'imdb:tt4430212', releaseYear: 2015, externalIds: { imdbId: 'tt4430212' } }),
    ]);
    assert.equal(res.length, 2);
  });

  it('never merges same title with different media types (movie vs series)', () => {
    const res = deduplicateMediaResults([
      baseItem({ id: 'm1', category: 'movie', releaseYear: 2020 }),
      baseItem({ id: 's1', category: 'series', releaseYear: 2020 }),
    ]);
    assert.equal(res.length, 2);
  });

  it('detects release-style titles', () => {
    assert.equal(isReleaseStyleTitle('Drishyam ( 2015) 1080p Blu Ray x264'), true);
    assert.equal(isReleaseStyleTitle('[ Hot Cima.com]. Drishyam. 2015. 1080p'), true);
    assert.equal(isReleaseStyleTitle('Drishyam'), false);
    assert.equal(isReleaseStyleTitle('Drishyam 2'), false);
  });

  it('handles missing and invalid poster URLs with branded fallback', () => {
    assert.ok(resolvePosterUrl({ posterW500: 'not-a-url' }, 'Drishyam').startsWith('data:image/svg+xml'));
    assert.ok(resolvePosterUrl({}, 'Drishyam').startsWith('data:image/svg+xml'));
  });
});
