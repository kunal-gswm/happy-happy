# Fix Internet Archive False-Positive Matching

**Date:** 2026-11-29  
**Module:** `apps/backend/src/providers/archive/ArchiveMatcher.ts`, `apps/backend/src/services/ProviderRegistry.ts`

---

## 1. Root Cause

`InternetArchiveProvider.resolveSources` previously evaluated Archive search candidates using `computeFuzzyScore(query.title, candidateTitle)` from `@happy-happy/shared` with a `>= 0.88` threshold. Because `computeFuzzyScore` was designed for search autocomplete (`nt.startsWith(nq) -> 0.95`, `nt.includes(nq) -> 0.88`), any candidate whose title *started with* the requested title received `0.95` and was accepted—even when the candidate had completely different extra words (`Dishoom` → `Dishoom Dishoom Diabetes`), sequel words (`The Dark Knight` → `The Dark Knight Rises`), or a 2-minute clip runtime.

Additionally, `InternetArchiveProvider` did not validate `files[].length` (duration) against the requested media type or penalize missing release years/runtimes.

---

## 2. New Matching Rules & Confidence Thresholds (`ArchiveMatcher.ts`)

Every search-based candidate is evaluated in two stages and classified into one of three explicit outcomes:
- **`ACCEPT`** (`confidence >= 0.85`): Strong normalized title match + consistent release year + plausible media-type-aware runtime.
- **`LOW_CONFIDENCE`**: Ambiguous subtitle/variant match or missing runtime metadata (`durationSeconds` absent/0). **Never returned as a playable source.**
- **`REJECT`**: Disqualifying extra tokens (`trailer`, `clip`, `sample`, `rises`, `returns`, `documentary`, `diabetes`, etc.), token overlap ratio `< 0.75`, year mismatch `> 2` years, or implausible runtime. **Never returned as a playable source.**

### Title Normalization & Comparison
- NFKD Unicode decomposition + diacritic stripping (`Amélie` → `amelie`).
- Strips trailing `(YYYY)` / `[YYYY]`, normalizes `&` → `and`, strips punctuation, collapses whitespace.
- Leading articles (`the`, `a`, `an`) normalized only when remaining tokens match.
- Checks `query.title`, `query.originalTitle`, and `alternateTitles`.

### Media-Type-Aware Runtime Validation
- **Feature Movie** (`category: 'movie'`, not short/documentary): minimum `40 minutes` (`2400s`), and must be `>= 55%` of `expectedRuntimeMinutes` when known.
- **Documentary** (`category: 'documentary'` or `'Documentary'` genre): minimum `15 minutes` (`900s`).
- **Short Film** (`category: 'short'`, `'Short'` genre, or `expectedRuntimeMinutes <= 40`): `30s` – `60m`.
- **TV Series / Episode**: minimum `10 minutes` (`600s`) (note: episodic queries remain disabled for title-only Archive matching).
- **Missing Runtime**: Classified as `LOW_CONFIDENCE` (never auto-accepted).

---

## 3. Verification & Test Results

Executed `npm run build:backend && npm test`:
- **`@happy-happy/shared`**: **11 / 11 passing**
- **`@happy-happy/backend`**: **48 / 48 passing**, `1` skipped (`TEST_POSTGRES_URL` not set)
- **`archive_matcher.test.ts`** verified:
  - `Dishoom` vs `Dishoom Dishoom Diabetes` (2 min) → `REJECT`
  - `The Dark Knight` vs `The Dark Knight Rises` → `REJECT`
  - `The Office` vs `The Office: A Documentary` → `REJECT`
  - `Night of the Living Dead (1968)` (96 min) → `ACCEPT`
  - Legitimate public-domain short (`A Trip to the Moon`, 14 min) → `ACCEPT`
  - Documentary (`The City`, 44 min) → `ACCEPT`
  - Movie with missing runtime (`His Girl Friday`) → `LOW_CONFIDENCE`
  - Unicode (`Amélie`), alternate title (`Seven Samurai` / `Shichinin no Samurai`), year mismatch (`Dune` 2021 vs 1984), trailer rejection, and malformed metadata.
  - **Live Internet Archive API**: `Dishoom (2016)` returned `0` playable sources (`available: false`); `Night of the Living Dead (1968)` matched cleanly.

---

## 4. Remaining Limitations
- Items explicitly opened by `archive:<identifier>` bypass title-search filtering (while still requiring playable video files and reachable HTTP `HEAD` validation).
- Community-uploaded Internet Archive items with missing `length` metadata in `files[]` are classified as `LOW_CONFIDENCE` rather than `ACCEPT` to prevent false positives.
