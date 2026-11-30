# Fix: Movie Source Resolution, Year Diagnostics, Provider Visibility & Cast Portraits

**Date:** 2026-11-30  
**Affected Components:**
- `packages/shared/src/types.ts`
- `apps/backend/src/services/ProviderRegistry.ts`
- `apps/backend/src/services/SourceResolver.ts`
- `apps/web/src/pages/MediaDetailPage.tsx`
- `apps/backend/src/source_resolution_diagnostics.test.ts`

---

## 1. Root Cause Analysis

1. **Year Mismatch Diagnostic Ambiguity (`2016 vs 2026`)**:
   - On *The Odyssey* (`imdb:tt33764258`, release year `2026`), Internet Archive returned an unrelated `2016` upload. The diagnostic string `Year mismatch (2016 vs 2026)` did not identify which year belonged to the Archive candidate vs. the requested movie, and `ProviderRegistry` parsed `d.year` with `Number(...)` instead of safe 4-digit regex extraction (which could yield `NaN` on `"2016-05-12"` or array fields).
   - Verified `getFullYear()` is **not** used anywhere in the codebase to fabricate missing release years.
2. **Hidden Unconfigured / Disabled Providers (`SourceResolver.ts`)**:
   - `SourceResolver.resolve()` only looped over `getEnabledProviders()`, omitting disabled or unconfigured providers (such as `Jellyfin Media Server` or disabled addons) from `diagnostics`.
   - `Authorized Sources` always displayed a generic `"Add a local media folder or connect an authorized media server in Settings"` message regardless of which providers were queried or failed.
3. **Blank Cast Placeholders & Stale Detail State (`MediaDetailPage.tsx`)**:
   - `getImdbDetail` returns cast names without `profileUrl`, and `MediaDetailPage` rendered empty `bg-[#14161A]` boxes with no initials fallback or `onError` handling.
   - `MediaDetailPage` did not clear `detail`/`resolution` or guard in-flight promises with an `active` flag when `mediaId` changed.

---

## 2. Changes Implemented

1. **Structured Provider Diagnostics (`packages/shared/src/types.ts`, `SourceResolver.ts`)**:
   - Added `enabled?: boolean` and `status?: 'available' | 'no_match' | 'rejected' | 'error' | 'disabled' | 'not_configured'` to `ProviderDiagnostic`.
   - `SourceResolver.resolve()` now includes disabled/unconfigured providers in `diagnostics` with `status: 'not_configured'` or `'disabled'` without querying them, and generates dynamic `fallbackRecommendation` messages based on queried/errored/unconfigured providers.
2. **Safe Year Extraction & Explicit Rejection (`ProviderRegistry.ts`)**:
   - Extracted 4-digit years safely from string or array `d.year` / `metadata.year` fields and validated `query.year` within `1888–2035`.
   - Emitted explicit `"Archive candidate year <docYear> does not match requested year <queryYear>"` with `status: 'rejected'` / `'no_match'`.
3. **Cast Portraits, Diagnostic Badges & Detail State (`MediaDetailPage.tsx`)**:
   - Added `CastAvatar` component with `onError` handling and styled initials portraits (`MD`, `TH`, etc.) when `profileUrl` is absent or fails to load.
   - Updated Technical Source Diagnostics to display `Available`, `No Match`, `Rejected`, `Error`, `Disabled`, and `Not Configured` badges.
   - Reset `detail`/`resolution` and added `active` cancellation guard on `mediaId` change.

---

## 3. Verification Results

### Automated Tests (`source_resolution_diagnostics.test.ts` + Full Workspace Build)
- **Full Workspace Build (`shared`, `db`, `backend`, `web`, `desktop`)**: Succeeded.
- **`source_resolution_diagnostics.test.js`**: **2 / 2 passing**
  - `2016` release year preserved; missing year stays `undefined`; `2016` vs `2026` Archive candidate rejected with explicit reason.
  - Configured Streaming Addon (`Diag Addon`) queried & returned; unconfigured `Jellyfin Media Server` reported as `not_configured` (`enabled: false`); disabled `Internet Archive` reported as `disabled` (`enabled: false`).

### Live Browser Verification (`http://localhost:5173/movies` → `The Odyssey (2026)`)
- **Canonical ID**: `imdb:tt33764258`, **Year**: `2026`, **Cast**: `Matt Damon` (`MD`), `Tom Holland` (`TH`) rendered with styled initials portraits.
- **Technical Source Diagnostics**:
  - `Local Media Library` | `No Match` | `10ms` | `No matching file in local library`
  - `Internet Archive (Public Domain)` | `Rejected` | `853ms` | `No verified Internet Archive match (Archive candidate year 2016 does not match requested year 2026)`
  - `Jellyfin Media Server` | `Not Configured` | `—` | `Not configured (connect your Jellyfin server in Settings)`
- **Console / Network Errors**: `0`.
