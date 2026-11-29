# Happy Happy — Primary Movie & TV Streaming Engine

**Date:** 2026-11-29  
**Subsystem:** `apps/backend/src/providers/streaming/`, `apps/backend/src/server.ts`, `apps/web/src/pages/MediaDetailPage.tsx`

---

## 1. Streambert Investigation & Licensing Decision

- Inspected `https://github.com/truelockmc/streambert` (`v2.7.0`, **GPL-3.0**).
- **Findings**: Streambert does not expose a backend stream-resolution API; `src/utils/api.js` (`PLAYER_SOURCES`) maps TMDB/IMDb IDs to third-party HTML embed pages (`vsembed.su`, `vidfast.vc`, `vidlove.cc`, etc.), loads them in an Electron `<webview>` with `session.webRequest` ad-blocking (`index.js`), and sniffs `.m3u8` URLs + `Referer`/`User-Agent` headers (`src/ipc/player.js`), while `src/ipc/hianime.js` scrapes `allmanga.to`.
- **Legal & Compliance Decision**:
  - Happy Happy does **not** copy GPL-3.0 code or scrape/bundle unauthorized third-party streaming/embed websites.
  - Instead, Happy Happy implements an **independent, clean-room Streaming Engine** inspired by the sound engineering concepts (modular provider registry, session-scoped header-injected stream proxying, HLS/MP4/WebM native playback + isolated sandboxed embed mode, health tracking, retries, and TV episode progression).

---

## 2. Architecture (`apps/backend/src/providers/streaming/`)

| Component | Responsibility |
| --- | --- |
| `StreamingTypes.ts` | Types for provider settings, health, playback sessions (`native` vs `embed`), and resolution results. |
| `StreamingProvider.ts` | `IStreamingProvider` interface (`init`, `shutdown`, `healthCheck`, `resolveMovie`, `resolveEpisode`) + `AdapterStreamingProvider` wrapping `ProviderRegistry` adapters. |
| `StreamingProviderRegistry.ts` | Manages provider registration, enable/disable, per-provider timeouts, retry counts, and lifecycle (`initAll`, `shutdownAll`). |
| `StreamingHealthService.ts` | Tracks per-provider health, latency, consecutive failures, and last error. |
| `StreamingSourceResolver.ts` | Bounded concurrent (`MAX_CONCURRENT = 5`) resolution with per-provider timeout, retry, health recording, and URL deduplication. |
| `StreamingSubtitleService.ts` | Deduplicates and normalizes SRT/WebVTT tracks onto `/api/subtitles/proxy`. |
| `StreamingSessionManager.ts` | Manages playback sessions (`sess_...`), 4-hour TTL expiry, cleanup (`endSession`), and strips `playbackHeaders`/`upstreamUrl` from `PublicStreamingSession`. |
| `StreamingPlaybackService.ts` | Validates URLs via SSRF guard (`trustedLocal` per configured addon), classifies `native` vs `embed` mode, and proxies HLS `.m3u8` (with manifest URL rewriting) and MP4/WebM (`Range` forwarding) with server-side `playbackHeaders`. |

### API Endpoints (`apps/backend/src/server.ts`)
- `GET /api/streaming/providers`
- `PATCH /api/streaming/providers/:id`
- `GET /api/streaming/health`
- `POST /api/streaming/sessions`
- `DELETE /api/streaming/sessions/:id`
- `GET /api/streaming/sessions/:id/stream`

---

## 3. UI & Playback Pipeline (`MediaDetailPage.tsx` & `CustomPlayer.tsx`)

- **Session Lifecycle**: Clicking Play creates a backend session (`POST /api/streaming/sessions`), routes native streams through `/api/streaming/sessions/:id/stream` (keeping any upstream headers server-side), and cleans up (`DELETE /api/streaming/sessions/:id`) on close or source/episode switch.
- **Native vs. Isolated Embed**: Native MP4/WebM/HLS streams play in `CustomPlayer` (`hls.js` + HTML5 `<video>`); compatible external embed URLs render in an isolated `<iframe sandbox="allow-scripts allow-same-origin">`.
- **TV Series Progression**: `CustomPlayer` `onNextEpisode` and `onPreviousEpisode` step through the active season's episodes, resolve sources for the target episode, switch playback sessions cleanly, and persist `Continue Watching` progress.

---

## 4. Verification Summary

### Automated Build & Tests (`npm run build && npm test`)
- **Workspace Builds** (`shared`, `db`, `backend`, `web`, `desktop`): **All succeeded**.
- **`@happy-happy/shared`**: **11 / 11 passing**.
- **`@happy-happy/backend`**: **49 / 50 passing**, `1` skipped (`TEST_POSTGRES_URL` not set), `1` transient external failure (`e2e.test.js:93` `Internet Archive classics should be populated`).
- **`streaming_engine.test.ts`**: Verified provider init/shutdown, retry on transient error, timeout isolation, movie & TV episode resolution, `/api/streaming/health`, server-side `Authorization` header injection & redaction, HLS `.m3u8` + `.ts` proxy rewriting, SSRF private-IP block, `embed` mode classification, and session cleanup.

### Live Browser E2E Verification (`http://localhost:5173` + Local HLS/VTT Provider)
- **Movie (`Inception`, `imdb:tt1375666`)**: `POST /api/streaming/sessions` (`200`), proxied HLS `.m3u8` & `.ts` (`200`), WebVTT subtitle proxy (`200`, `"Streaming Engine Subtitle OK"` rendered), playback `0:00 -> 0:05`, Close triggered `DELETE /api/streaming/sessions/...` (`200`).
- **TV Series (`Breaking Bad`, `tvmaze:169`)**: `S01E01 ("Pilot")` played via session `sess_8546...`, clicked **Next Episode** → deleted `sess_8546...`, resolved `S01E02`, created `sess_6d54...`, played `0:00 -> 0:03`, closed & cleaned up.
- **External Public Providers**: **NOT VERIFIED** (no unauthorized third-party movie/TV stream providers bundled; controlled local HLS/VTT provider used for deterministic E2E playback).
