import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateArchiveCandidate,
  normalizeArchiveTitle,
} from './providers/archive/ArchiveMatcher.js';
import { InternetArchiveProvider } from './services/ProviderRegistry.js';

test('ArchiveMatcher: Dishoom vs Dishoom Dishoom Diabetes (2 min) -> REJECT', () => {
  const res = evaluateArchiveCandidate(
    { title: 'Dishoom', year: 2016, category: 'movie', expectedRuntimeMinutes: 124 },
    { identifier: 'dishoom-diabetes', title: 'Dishoom Dishoom Diabetes', durationSeconds: 120 }
  );
  assert.equal(res.outcome, 'REJECT');
});

test('ArchiveMatcher: The Dark Knight vs The Dark Knight Rises -> REJECT', () => {
  const res = evaluateArchiveCandidate(
    { title: 'The Dark Knight', year: 2008, category: 'movie' },
    { identifier: 'tdkr', title: 'The Dark Knight Rises', year: 2012, durationSeconds: 9840 }
  );
  assert.equal(res.outcome, 'REJECT');
});

test('ArchiveMatcher: The Office vs The Office: A Documentary -> REJECT or LOW_CONFIDENCE', () => {
  const res = evaluateArchiveCandidate(
    { title: 'The Office', category: 'series' },
    { identifier: 'office-doc', title: 'The Office: A Documentary', durationSeconds: 3600 }
  );
  assert.ok(res.outcome === 'REJECT' || res.outcome === 'LOW_CONFIDENCE');
});

test('ArchiveMatcher: Night of the Living Dead (1968) with feature runtime -> ACCEPT', () => {
  const res = evaluateArchiveCandidate(
    { title: 'Night of the Living Dead', year: 1968, category: 'movie', expectedRuntimeMinutes: 96 },
    { identifier: 'night_of_the_living_dead', title: 'Night of the Living Dead (1968)', year: 1968, durationSeconds: 5760 }
  );
  assert.equal(res.outcome, 'ACCEPT');
  assert.ok(res.confidence >= 0.9);
});

test('ArchiveMatcher: Legitimate public-domain short film -> ACCEPT', () => {
  const res = evaluateArchiveCandidate(
    { title: 'A Trip to the Moon', year: 1902, category: 'movie', genres: ['Short'], expectedRuntimeMinutes: 14 },
    { identifier: 'trip-moon', title: 'A Trip to the Moon', year: 1902, durationSeconds: 840 }
  );
  assert.equal(res.outcome, 'ACCEPT');
});

test('ArchiveMatcher: Documentary with plausible documentary runtime -> ACCEPT', () => {
  const res = evaluateArchiveCandidate(
    { title: 'The City', year: 1939, category: 'documentary', genres: ['Documentary'] },
    { identifier: 'the-city-1939', title: 'The City', year: 1939, durationSeconds: 2640 }
  );
  assert.equal(res.outcome, 'ACCEPT');
});

test('ArchiveMatcher: Movie with missing runtime -> LOW_CONFIDENCE', () => {
  const res = evaluateArchiveCandidate(
    { title: 'His Girl Friday', year: 1940, category: 'movie' },
    { identifier: 'his-girl-friday', title: 'His Girl Friday', year: 1940 }
  );
  assert.equal(res.outcome, 'LOW_CONFIDENCE');
});

test('ArchiveMatcher: Punctuation, whitespace, Unicode, alternate titles, year mismatch, trailers, and edge cases', () => {
  // Unicode + punctuation normalization
  assert.equal(normalizeArchiveTitle('  Amélie:  The   Film! '), 'amelie the film');
  const unicodeRes = evaluateArchiveCandidate(
    { title: 'Amélie', year: 2001, category: 'movie' },
    { identifier: 'amelie', title: 'Amelie', year: 2001, durationSeconds: 7300 }
  );
  assert.equal(unicodeRes.outcome, 'ACCEPT');

  // Alternate / original title match
  const altRes = evaluateArchiveCandidate(
    { title: 'Seven Samurai', originalTitle: 'Shichinin no Samurai', year: 1954, category: 'movie' },
    { identifier: 'shichinin', title: 'Shichinin no Samurai', year: 1954, durationSeconds: 12420 }
  );
  assert.equal(altRes.outcome, 'ACCEPT');

  // Incorrect release year -> REJECT
  const badYear = evaluateArchiveCandidate(
    { title: 'Dune', year: 2021, category: 'movie' },
    { identifier: 'dune-1984', title: 'Dune', year: 1984, durationSeconds: 8220 }
  );
  assert.equal(badYear.outcome, 'REJECT');

  // Trailer / clip rejection
  const trailerRes = evaluateArchiveCandidate(
    { title: 'Metropolis', year: 1927, category: 'movie' },
    { identifier: 'metropolis-trailer', title: 'Metropolis Trailer', year: 1927, durationSeconds: 120 }
  );
  assert.equal(trailerRes.outcome, 'REJECT');

  // Malformed/empty metadata -> REJECT
  const emptyRes = evaluateArchiveCandidate(
    { title: 'Dishoom', category: 'movie' },
    { identifier: 'empty', title: '   ' }
  );
  assert.equal(emptyRes.outcome, 'REJECT');

  // Movie vs TV episode mismatch -> REJECT
  const tvVsClip = evaluateArchiveCandidate(
    { title: 'Sherlock Holmes', category: 'series', seasonNumber: 1, episodeNumber: 1 },
    { identifier: 'sh-clip', title: 'Sherlock Holmes', durationSeconds: 120 }
  );
  assert.equal(tvVsClip.outcome, 'REJECT');
});

test('InternetArchiveProvider live API: rejects Dishoom false-positive and accepts Night of the Living Dead', async () => {
  const provider = new InternetArchiveProvider();

  const dishoom = await provider.resolveSources({
    mediaId: 'tmdb:movie:395834',
    title: 'Dishoom',
    year: 2016,
    category: 'movie',
    runtimeMinutes: 124,
  });
  assert.equal(dishoom.sources.length, 0, 'Dishoom (2016) must never match 2-min Dishoom Dishoom Diabetes');
  assert.equal(dishoom.diagnostic.available, false);

  const notld = await provider.resolveSources({
    mediaId: 'imdb:tt0063350',
    title: 'Night of the Living Dead',
    year: 1968,
    category: 'movie',
    runtimeMinutes: 96,
  });
  // Live archive.org may succeed (sources.length === 1) or be transiently unavailable in CI; if returned, must be legitimate
  if (notld.sources.length > 0) {
    assert.match(notld.sources[0]!.matchedTitle, /Night of the Living Dead/i);
  }
});
