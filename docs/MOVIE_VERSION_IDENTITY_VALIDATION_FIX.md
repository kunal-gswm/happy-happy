# Movie Version & Identity Validation Fix (`The Odyssey 2026` vs `1997`)

## 1. Root Cause Analysis

1. **Missing Metadata Year Bypass (`ArchiveMatcher.ts`):** Previously, when `query.year` was `2026` and `candidate.year` was `undefined`, `evaluateArchiveCandidate` only deducted `0.06` from `confidence` (`1.0 - 0.06 = 0.94 >= 0.85`). Because `normalizeArchiveTitle("The Odyssey (1997)")` stripped `(1997)` without extracting it first, an Internet Archive upload titled `"The Odyssey (1997)"` lacking a `metadata.year` field scored `0.94` and was returned as `ACCEPT` (`Verified Available`).
2. **No Explicit Identity Status Separation:** `PlayableSource` and `ProviderDiagnostic` did not separate `VERIFIED_MATCH`, `POSSIBLE_MATCH`, and `REJECTED` or track `sourceDiscovered`, `mediaIdentityVerified`, and `playbackFormatSupported`.
3. **Unranked Archive Search (`ProviderRegistry.ts`):** `archive.org/advancedsearch.php` returned 8 unranked rows, allowing derivative uploads (e.g., `"Saturday Fright Theater Presents..."`) to displace canonical public-domain uploads like `Night of the Living Dead (1968)`.

---

## 2. Implemented Fixes

1. **Shared Identity & Availability States ([types.ts](../packages/shared/src/types.ts)):**
   - Added `IdentityValidationStatus = 'VERIFIED_MATCH' | 'POSSIBLE_MATCH' | 'REJECTED'`.
   - Added `matchedYear`, `identityStatus`, `identityReason`, `sourceDiscovered`, `mediaIdentityVerified`, and `playbackFormatSupported` to `PlayableSource` and `ProviderDiagnostic`.
2. **Version-Aware `ArchiveMatcher` ([ArchiveMatcher.ts](../apps/backend/src/providers/archive/ArchiveMatcher.ts)):**
   - Added `extractYearFromTitle(raw)` to extract explicit `(YYYY)` / `[YYYY]` / trailing `YYYY` release years before title normalization strips them.
   - Confirmed year mismatches (`|query.year - effectiveCandidateYear| > 2`) always return `REJECT` (`identityStatus: 'REJECTED'`).
   - Missing candidate year (`query.year && !effectiveCandidateYear`) or missing requested year on a movie adaptation (`!query.year && effectiveCandidateYear`) now returns `LOW_CONFIDENCE` (`identityStatus: 'POSSIBLE_MATCH'`) and **never** `VERIFIED_MATCH`.
   - Alternate/original title matches still run full release-year validation unconditionally.
3. **Provider & Resolver Enforcement ([ProviderRegistry.ts](../apps/backend/src/services/ProviderRegistry.ts), [SourceResolver.ts](../apps/backend/src/services/SourceResolver.ts), [server.ts](../apps/backend/src/server.ts)):**
   - `buildSourceQueryFromDetail` passes `directors` and canonical `releaseYear`.
   - `InternetArchiveProvider` sorts `advancedsearch.php` by `downloads desc` (`rows=15`), rejects year mismatches pre-metadata using `d.year ?? extractYearFromTitle(title)`, and only emits `PlayableSource` items with `identityStatus: 'VERIFIED_MATCH'` and `mediaIdentityVerified: true`.
   - `SourceResolver` filters out any source without `VERIFIED_MATCH`, and `POST /api/streaming/sessions` rejects `REJECTED` / `POSSIBLE_MATCH` candidates.
4. **UI Separation ([MediaDetailPage.tsx](../apps/web/src/pages/MediaDetailPage.tsx)):**
   - Filters `verifiedSources` so `"Verified Available"` and active `Play` buttons appear only for `VERIFIED_MATCH` sources, displaying `Matched: {title} ({year})`.
   - Rejected candidates appear only in **Technical Source Diagnostics** with their rejection reason.

---

## 3. Verification Results

- **Regression Tests ([archive_matcher.test.ts](../apps/backend/src/archive_matcher.test.ts)):** `11` passed, `0` failed, covering:
  - `The Odyssey (2026)` vs `The Odyssey (1997)` (both explicit `year: 1997` and title-only `(1997)`) → `REJECTED`
  - `The Odyssey (2026)` vs `Super Mario Odyssey: Jump from the Odyssey` → `REJECTED`
  - `The Odyssey (1997)` vs `The Odyssey (1997)` → `VERIFIED_MATCH` (`ACCEPT`)
  - `King Kong (2005)` vs `King Kong (1933)` → `REJECTED`
  - `Dune (2021)` vs `Dune (1984)` → `REJECTED`
  - Missing candidate year with same title → `POSSIBLE_MATCH` (never `VERIFIED_MATCH`)
  - Alternate title with mismatched year → `REJECTED`
  - Live `InternetArchiveProvider` check for `The Odyssey (2026)` (`imdb:tt33764258`) → `0` sources, `mediaIdentityVerified: false`
- **Live Browser Verification (`http://localhost:5173`):**
  - **`The Odyssey` (`2026`, `imdb:tt33764258`, Matt Damon, Tom Holland):** Shows `No Authorized Playable Source Available`, `0` Play buttons, and Technical Source Diagnostics reports `Internet Archive (Public Domain)` = `Rejected` (`899ms`, `No verified Internet Archive match (Archive candidate year 2016 does not match requested year 2026)`).
  - **`Night of the Living Dead` (`1968`, `imdb:tt0063350`):** Shows `Matched: Night of the Living Dead (1968) • License: public domain`, `Verified Available`, `1080p • MP4`, and streams cleanly via HTTP `206` (`28:15` → `28:22 / 1:35:52`, `1920x1080`, `2590 kbps`, `Buffer ahead: 7.9s`, `Dropped frames: 0`).
