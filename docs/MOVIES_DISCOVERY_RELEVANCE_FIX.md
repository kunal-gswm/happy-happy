# Fix: Movies Discovery & Search Relevance Pipeline

**Date:** 2026-11-30  
**Affected Components:**
- `apps/backend/src/services/MetadataService.ts`
- `apps/backend/src/services/SearchService.ts`
- `apps/web/src/pages/DiscoverPage.tsx`
- `apps/web/src/components/MediaCard.tsx`
- `apps/web/src/api/client.ts`
- `apps/backend/src/movies_discovery_relevance.test.ts`

---

## 1. Root Cause

1. **Keyless Discovery Fallback to Raw Internet Archive (`MetadataService.getHomeFeeds` + `DiscoverPage.tsx`)**:
   - When no TMDB API key was configured, `MetadataService.getHomeFeeds()` populated `trendingMovies` from `fetchArchiveCollectionMovies('sci_fi_horror OR film_noir')` and `DiscoverPage.tsx` merged `[...feeds.trendingMovies, ...feeds.publicDomainClassics]` on `/movies`.
   - This filled the Movies page with raw `archive.org` `feature_films` sorted by downloads (`Sex Madness (1938)`, `Charlie Chaplin Festival (1938)`, `Dr. Sex.`, `Voyage to the Planet of Prehistoric Women (1967)`, etc.) with low-resolution `archive.org/services/img/...` title-card screenshots.
2. **Unfiltered Archive Search (`MetadataService.searchArchiveMovies` + `SearchService.ts`)**:
   - `searchArchiveMovies(query)` ran an unrestricted `(${query})` full-text search on `archive.org` without scoping to `title:(...)` or checking `ArchiveMatcher`, and `SearchService.search()` only sorted results without enforcing a minimum relevance threshold.
3. **Client Request Ordering (`DiscoverPage.tsx`)**:
   - Lacked a monotonic `requestSeqRef` guard alongside `AbortController`, and did not surface `providerFailures` telemetry or a clear `Curated discovery` vs `Search results` mode indicator.

---

## 2. Changes Implemented

1. **Curated Keyless Movie Discovery (`MetadataService.ts`)**:
   - Added `fetchCinemetaTrendingMovies()` (`https://v3-cinemeta.strem.io/catalog/movie/top.json`) as the curated keyless movie discovery feed with official posters, IMDb IDs, ratings, and release years instead of arbitrary `archive.org` uploads.
   - Kept `publicDomainClassics` separate from `/movies` curated discovery in `DiscoverPage.tsx`.
2. **Strict Search Relevance Filtering (`MetadataService.ts`, `SearchService.ts`)**:
   - Scoped `searchArchiveMovies` to `title:("${cleanQ}")` and filtered via `evaluateTitleSimilarity(query, item.title).outcome === 'ACCEPT'`.
   - Added a minimum search relevance gate (`computeSearchRank(query, item) >= 48` and `evaluateTitleSimilarity !== 'REJECT'` for Archive-only items) in `SearchService.ts`.
3. **DiscoverPage & MediaCard Hardening (`DiscoverPage.tsx`, `MediaCard.tsx`, `client.ts`)**:
   - Added `requestSeqRef` monotonic sequence guard so stale responses never overwrite newer queries.
   - Added clear `Curated discovery • N` vs `Search results • N` header states, Clear (`X`) button, partial provider warning banner (`telemetry.providerFailures`), and `"No relevant movies found for this search."` empty state.
   - Validated `releaseYear` range (`1888–2035`) in `MediaCard.tsx` with clean `—` fallback and `onError` SVG poster fallback.

---

## 3. Verification Results

### Automated Tests (`movies_discovery_relevance.test.ts` + Workspace Build)
- **Full Workspace Build (`shared`, `db`, `backend`, `web`, `desktop`)**: Succeeded.
- **`movies_discovery_relevance.test.js`**: **2 / 2 passing**
  - Empty search returns `0` items.
  - `Dishoom` search returns `0` `Dishoom Dishoom Diabetes` or unrelated Archive items.
  - `Drishyam` search returns `0` unrelated Archive items.
  - `/api/discover/home` `trendingMovies` contains `0` arbitrary Archive items.
  - Pagination (`page=1` vs `page=2`) returns disjoint slices.
  - Deduplication merges identical movies while keeping `movie` and `series` separate; missing artwork uses branded SVG fallback.

### Live Browser E2E (`http://localhost:5173/movies`)
- **Initial Curated Discovery**: `Curated discovery • 24` (`The Bodyguard (2026)`, `The Odyssey (2026)`, `You Can See Everything (2026)`, `Steps (2026)`, `The End of Oak Street (2026)`, `The Hunger Games (2012)`). `0` broken images; none of `Sex Madness`, `Dr. Sex.`, `Charlie Chaplin Festival`, or `Voyage to the Planet of Prehistoric Women` appeared.
- **Search `"Dishoom"`**: `Search results • 7` (`Dishoom (2016)`, `Dishoom 'Permit Room Collection'`, `Dhoom`, `Dhoom 2`, `Dhoom 3`, etc.) — `Dishoom Dishoom Diabetes` absent.
- **Search `"Drishyam"`**: `Search results • 9` (`Drishyam (2015)`, `Drishyam (2013)`, `Drishyam 2`, etc.) — no unrelated Archive movies.
- **Clear (`X`) & Recent Chip Click**: Clearing returned to `Curated discovery • 24`; clicking `"Dishoom"` chip immediately executed the search (`Search results • 7`). `0` console/network errors.
