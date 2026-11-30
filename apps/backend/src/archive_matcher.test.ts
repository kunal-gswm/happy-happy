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


test('ArchiveMatcher Version Identity: Odyssey 2026 vs 1997, remakes, missing years, alternate titles', () => {
  // 1. The Odyssey (2026) vs The Odyssey (1997) with explicit year -> REJECT
  const odysseyExplicit = evaluateArchiveCandidate(
    { title: 'The Odyssey', year: 2026, category: 'movie', expectedRuntimeMinutes: 150 },
    { identifier: 'odyssey-1997', title: 'The Odyssey (1997)', year: 1997, durationSeconds: 10500 }
  );
  assert.equal(odysseyExplicit.outcome, 'REJECT');
  assert.equal(odysseyExplicit.identityStatus, 'REJECTED');

  // 2. The Odyssey (2026) vs The Odyssey (1997) when metadata.year is missing (only in title!) -> REJECT
  const odysseyTitleYear = evaluateArchiveCandidate(
    { title: 'The Odyssey', year: 2026, category: 'movie' },
    { identifier: 'odyssey-1997-no-meta-year', title: 'The Odyssey (1997)', durationSeconds: 10500 }
  );
  assert.equal(odysseyTitleYear.outcome, 'REJECT');
  assert.equal(odysseyTitleYear.identityStatus, 'REJECTED');
  assert.equal(odysseyTitleYear.matchedYear, 1997);

  // 3. The Odyssey (2026) vs Super Mario Odyssey: Jump from the Odyssey -> REJECT
  const marioOdyssey = evaluateArchiveCandidate(
    { title: 'The Odyssey', year: 2026, category: 'movie' },
    { identifier: 'mario-odyssey', title: 'Super Mario Odyssey: Jump from the Odyssey', year: 2026, durationSeconds: 5400 }
  );
  assert.equal(marioOdyssey.outcome, 'REJECT');
  assert.equal(marioOdyssey.identityStatus, 'REJECTED');

  // 4. The Odyssey (1997) vs The Odyssey (1997) -> VERIFIED_MATCH
  const odyssey1997 = evaluateArchiveCandidate(
    { title: 'The Odyssey', year: 1997, category: 'movie', expectedRuntimeMinutes: 174 },
    { identifier: 'odyssey-1997', title: 'The Odyssey (1997)', year: 1997, durationSeconds: 10440 }
  );
  assert.equal(odyssey1997.outcome, 'ACCEPT');
  assert.equal(odyssey1997.identityStatus, 'VERIFIED_MATCH');
  assert.equal(odyssey1997.matchedYear, 1997);

  // 5. King Kong (2005) vs King Kong (1933) -> REJECT
  const kingKong = evaluateArchiveCandidate(
    { title: 'King Kong', year: 2005, category: 'movie' },
    { identifier: 'king-kong-1933', title: 'King Kong (1933)', year: 1933, durationSeconds: 6000 }
  );
  assert.equal(kingKong.outcome, 'REJECT');
  assert.equal(kingKong.identityStatus, 'REJECTED');

  // 6. Dune (2021) vs Dune (1984) -> REJECT
  const dune = evaluateArchiveCandidate(
    { title: 'Dune', year: 2021, category: 'movie' },
    { identifier: 'dune-1984', title: 'Dune', year: 1984, durationSeconds: 8220 }
  );
  assert.equal(dune.outcome, 'REJECT');
  assert.equal(dune.identityStatus, 'REJECTED');

  // 7. Missing candidate year with same title -> POSSIBLE_MATCH (never VERIFIED_MATCH)
  const missingCandYear = evaluateArchiveCandidate(
    { title: 'The Odyssey', year: 2026, category: 'movie' },
    { identifier: 'odyssey-unknown-year', title: 'The Odyssey', durationSeconds: 7200 }
  );
  assert.equal(missingCandYear.outcome, 'LOW_CONFIDENCE');
  assert.equal(missingCandYear.identityStatus, 'POSSIBLE_MATCH');

  // 8. Alternate title must never bypass year validation
  const altBypassAttempt = evaluateArchiveCandidate(
    { title: 'The Odyssey', alternateTitles: ['Odyssey'], year: 2026, category: 'movie' },
    { identifier: 'odyssey-1997-alt', title: 'Odyssey', year: 1997, durationSeconds: 10000 }
  );
  assert.equal(altBypassAttempt.outcome, 'REJECT');
  assert.equal(altBypassAttempt.identityStatus, 'REJECTED');
});

test('InternetArchiveProvider live API: The Odyssey (2026) rejects 1997/2016/trailers', async () => {
  const provider = new InternetArchiveProvider();
  const res = await provider.resolveSources({
    mediaId: 'imdb:tt33764258',
    title: 'The Odyssey',
    year: 2026,
    category: 'movie',
    directors: ['Christopher Nolan'],
  });
  assert.equal(res.sources.length, 0, 'The Odyssey (2026) must never return an older adaptation or trailer');
  assert.equal(res.diagnostic.available, false);
  assert.equal(res.diagnostic.mediaIdentityVerified, false);
});
