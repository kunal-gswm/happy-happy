import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseMediaFilename } from './mediaParser.js';
import { computeFuzzyScore } from './fuzzySearch.js';
import { resolvePosterUrl } from './posterResolver.js';

describe('parseMediaFilename', () => {
  it('parses movie with year and mkv extension', () => {
    const res = parseMediaFilename('D:/Media/Movies/Interstellar (2014).mkv');
    assert.equal(res.title, 'Interstellar');
    assert.equal(res.year, 2014);
    assert.equal(res.category, 'movie');
    assert.equal(res.format, 'mkv');
  });

  it('parses TV series in Season folder with S01E01.mkv', () => {
    const res = parseMediaFilename('/media/tv/Breaking Bad/Season 01/S01E01.mkv');
    assert.equal(res.title, 'Breaking Bad');
    assert.equal(res.seasonNumber, 1);
    assert.equal(res.episodeNumber, 1);
    assert.equal(res.category, 'series');
    assert.equal(res.format, 'mkv');
  });

  it('parses dot-separated release with resolution and audio codec', () => {
    const res = parseMediaFilename('Night.of.the.Living.Dead.1968.1080p.BluRay.AAC.mp4');
    assert.equal(res.title, 'Night of the Living Dead');
    assert.equal(res.year, 1968);
    assert.equal(res.resolution, '1080p');
    assert.equal(res.audioCodec, 'aac');
    assert.equal(res.format, 'mp4');
  });
});

describe('computeFuzzyScore', () => {
  it('matches exact and typo-tolerant queries', () => {
    assert.equal(computeFuzzyScore('Interstellar', 'Interstellar'), 1);
    assert.ok(computeFuzzyScore('Interstelar', 'Interstellar') > 0.75);
    assert.ok(computeFuzzyScore('Breking Bad', 'Breaking Bad') > 0.75);
  });
});

describe('resolvePosterUrl', () => {
  it('follows strict poster priority order', () => {
    const url = resolvePosterUrl(
      {
        posterOriginal: 'https://image.tmdb.org/t/p/original/a.jpg',
        posterW500: 'https://image.tmdb.org/t/p/w500/a.jpg',
        posterW342: 'https://image.tmdb.org/t/p/w342/a.jpg',
      },
      'Test Movie'
    );
    assert.equal(url, 'https://image.tmdb.org/t/p/original/a.jpg');
  });

  it('falls back to branded SVG placeholder when no poster exists', () => {
    const url = resolvePosterUrl(undefined, 'Unknown Film');
    assert.ok(url.startsWith('data:image/svg+xml'));
    assert.ok(decodeURIComponent(url).includes('HAPPY HAPPY'));
  });
});
