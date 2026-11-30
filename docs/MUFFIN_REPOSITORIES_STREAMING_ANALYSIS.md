# Muffin Repositories Reverse-Engineering & Streaming Integration Analysis

## 1. The Three Local Muffin Repositories

| Folder | Package / Product Name | Remote Origin | Stack & Architecture | License |
| :--- | :--- | :--- | :--- | :--- |
| `D:\HH\muffin-live` | `muffin-live` ("Muffin Live TV / OpenStream") | `https://github.com/kunal-gswm/muffin-live.git` | Client-only React 19 + TypeScript (Strict) + Vite 8 + Tailwind CSS + `hls.js` (`^1.7.3`) | **No `LICENSE` file** (`"private": true`); `iptv-org/iptv` metadata is Unlicense |
| `D:\HH\muffin-monorepo` | `streambert-backend` / `bc1-ui` / `Muffin TV` | Local monorepo | Node.js `>=22` Express `^4.21.2` + Socket.IO `^4.8.3` + `better-sqlite3` `^13.0.3` + Electron `^31.0.0` + optional Puppeteer `^23.11.0` + React 19 + Vite 8 + `hls.js` `^1.7.2` | **No `LICENSE` file** (`"private": true`); backend extracted from `truelockmc/streambert` (`GPL-3.0`) |
| `D:\HH\muffin-repo` | `streambert-backend` / `bc1-ui` / `Muffin` | `https://github.com/kunal-gswm/muffin.git` | Node.js `>=22` Express `^4.21.2` + JSON flat-file `store.js` + optional Puppeteer `^23.11.0` + React 19 + Vite 8 + `hls.js` `^1.7.2` | **No `LICENSE` file** (`"private": true`); `backend/server.js` notes extracted from `truelockmc/streambert` (`GPL-3.0`) |

---

## 2. Reverse-Engineered Streaming Workflows

### A. `muffin-live` (Live IPTV Only)
- **Movie / Content Discovery:** No VOD movie or TMDB/IMDb metadata APIs. `BUILTIN_PLAYLISTS` (`src/services/playlistService.ts`) includes `iptv-org` category M3U feeds (including `categories/movies.m3u`), FreeCastHub, and Free-TV. `App.tsx` filters channels client-side with `useDebounce(searchQuery, 250)`. Channel IDs are deterministic hashes of `tvg-id` + stream URL (`src/services/m3uParser.ts`). `mergeSources` (`src/services/sourceMerger.ts`) deduplicates by `tvg:${tvgId}:${country}` or URL fingerprint.
- **Source Discovery & Failure Handling:** `PlaylistService.fetchMultipleSources` fetches enabled M3U URLs concurrently via `Promise.allSettled` (25s timeout, 1h in-memory cache) and falls back to `FALLBACK_SPORTS_CHANNELS` if all fail.
- **TV Episodes & Subtitles:** Not implemented (EPG modal shows unavailable; zero subtitle code).
- **Stream Extraction & Playback:** Direct `.m3u8` URLs from M3U playlists; `usePlayer.ts` attaches `hls.js` (`withCredentials = false`), verifies actual frame decoding (`currentTime > 0` or `readyState >= 2 && videoWidth > 0`), retries muted on `NotAllowedError`, and performs bounded recovery (`MAX_RECOVERIES = 1`) via `hls.recoverMediaError()` / `hls.startLoad()` before failing.

### B. `muffin-monorepo` ("Muffin TV" — VOD Movies, TV Shows, Anime)
- **Movie & TV Discovery:** Uses TMDB v3 REST API (`backend/src/services/tmdbClient.js`, Bearer `TMDB_API_KEY`, 5-min cache, max 4 concurrent requests, 3 retries). Anime uses AniList GraphQL (`https://graphql.anilist.co`). Uses raw TMDB IDs without cross-provider deduplication.
- **Source Discovery:** Hardcoded `PLAYER_SOURCES` in `backend/src/utils/constants.js` (`videasy` → `player.videasy.to`, `vidsrc` → `vsembed.su`, `vidking` → `www.vidking.net`). `TitleDetail.jsx` hardcodes `'vidking'` for both `handlePlay` (iframe embed) and `handleDownload` (Puppeteer extraction), with no automatic fallback across providers.
- **TV Episode Resolution:** Fetches `/tv/:id` and generates `1..episode_count` per season (`season_number > 0`). `backend/src/utils/episodeMappings.js` provides `EPISODE_GROUP_IDS` (16 anime series) and `applyEpisodeGroupMapping` via `/api/episode-groups/:tmdbId`, though `routes/sources.js` and `TitleDetail.jsx` do not invoke it automatically. Anime uses AllAnime GraphQL (`api.allanime.day/api`, `Referer: https://allmanga.to`) with AES-256-CTR (`decodeTobeparsed`) and hex cipher (`decodeAllanimeUrl`), though `AnimeDetail.jsx` `handlePlay` is stubbed.
- **Stream Extraction & Playback:**
  - **UI Playback:** Loads `vidking` embed URL inside an `<iframe>` in `MinimalPlayer.jsx` to bypass CORS.
  - **Download Extraction (`backend/src/services/streamExtractor.js`):** Launches headless Chromium via Puppeteer (`MAX_PAGES = 2`, `PAGE_TIMEOUT = 30000`ms), blocks ad/tracker hosts via `blocklist.js`, clicks `(640, 360)` twice to dismiss overlays, and sniffs the first `.m3u8` and `.vtt` network responses. Spawns `N_m3u8DL-RE.exe` (`downloadManager.js`) with hardcoded `Origin`/`Referer: https://vidking.net`.
  - **Native Player (`MinimalPlayer.jsx`):** Uses `hls.js` (`maxMaxBufferLength: 60`), maps `MANIFEST_PARSED` levels to `Auto` / `${height}p`, syncs Watch Party via Socket.IO, and renders a 15-second "Up Next" episode countdown.
- **Subtitles:** `backend/src/services/subtitleService.js` + `routes/subtitles.js` query SubDL (`api.subdl.com`) and Wyzie (`sub.wyzie.ru`), enforce an `ALLOWED_SUBTITLE_HOSTS` + DNS IPv4 SSRF guard on `/api/subtitles/download`, and extract `.srt`/`.vtt`/`.ass` from ZIP archives (10 MB zip-bomb limit). However, **no SRT-to-VTT conversion exists** and **no frontend component calls `/api/subtitles/*`**.

### C. `muffin-repo` (Earlier/Leaner Muffin)
- Shares the exact same `PLAYER_SOURCES` (`videasy`, `vidsrc`, `vidking`), `tmdbClient.js`, `streamExtractor.js`, `animeResolver.js`, `subtitleService.js`, and `MinimalPlayer.jsx` architecture as `muffin-monorepo`, using JSON flat-file `store.js` instead of `better-sqlite3`, and omitting Electron + Watch Party.

---

## 3. Technical Comparison & Comparison Against Happy Happy

| Capability | `muffin-live` | `muffin-monorepo` / `muffin-repo` | Happy Happy (Before) | Happy Happy (After Integration) |
| :--- | :--- | :--- | :--- | :--- |
| **VOD Metadata & Deduplication** | None (Live IPTV only) | TMDB v3 raw results (requires key) | TMDB + TVMaze + Internet Archive + `deduplicateMediaResults` | **Kept Happy Happy** (stronger multi-provider + year/type dedup) |
| **Source Discovery** | M3U playlists (`iptv-org`, etc.) | Hardcoded pirate embed URLs (`videasy`, `vidsrc`, `vidking`) + Puppeteer `.m3u8` click-sniffing | `ProviderRegistry` (`Local`, `Jellyfin`, `Internet Archive`, `Addons`, `IPTV`, `StreambertTemplateAdapter`) | **Kept & upgraded** `StreambertTemplateAdapter` (probing, JSON manifests, honest HTML rejection) + **enabled episodic `InternetArchiveProvider`** |
| **MP4 / HLS Proxy Streaming** | Direct client `hls.js` | Direct `<iframe>` embed (or `N_m3u8DL-RE` CLI) | `StreamingPlaybackService.proxySessionStream` buffered full MP4 in memory (timed out on 739 MB MP4!) | **Fixed**: chunked `Readable.fromWeb(upstream.body)` + HTTP `206` Range forwarding + HLS manifest rewriting |
| **Player Resilience & UX** | Frame verification, muted autoplay fallback, `MAX_RECOVERIES = 1` | HLS quality levels, 15s "Up Next" countdown | `CustomPlayer` had HLS levels, stats, subtitles, VLC launch; lacked bounded HLS recovery, muted autoplay, Up Next, Switch Source | **Combined**: added `MAX_HLS_RECOVERIES = 1`, muted autoplay fallback (`muffin-live`), 15s "Up Next" countdown (`muffin-monorepo`), and `Switch Source` button |
| **Subtitles** | None | SubDL + Wyzie + ZIP + SSRF guard (unused in UI, no VTT conversion) | `SubtitleService` (SRT→VTT), `/api/subtitles/proxy`, `StreambertSubtitleService` | **Wired** `api.getStreambertSubtitles` into `MediaDetailPage` + `trustedLocal` support in `/api/subtitles/proxy` |

---

## 4. Selected Implementation, Security & Licensing Decisions

1. **Why we did NOT adopt `muffin-monorepo`'s Puppeteer embed scraper or `PLAYER_SOURCES`:**
   - `videasy`, `vidsrc`, `vidking`, and `allmanga.to` are unauthorized third-party streaming/scraping targets. Scraping them via headless Chromium overlay clicks violates authorization boundaries and produces brittle failures.
   - Instead, we adopted the **legitimate, high-value engineering** from `muffin-live` (`usePlayer.ts` bounded HLS recovery + muted autoplay retry) and `muffin-monorepo` (`MinimalPlayer.jsx` 15s "Up Next" countdown, `subtitleService.js` SSRF/ZIP hardening, `episodeMappings.js`), while fixing Happy Happy's real playback bottlenecks (`StreamingPlaybackService` MP4 streaming proxy and episodic `InternetArchiveProvider` lookup).
2. **Licensing & Attribution:**
   - Updated [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) with notices for `truelockmc/streambert` (`GPL-3.0`) and `muffin-live` / `muffin-monorepo` / `muffin-repo` (used with user permission; no upstream `LICENSE` file).
3. **Security Preserved:**
   - Original `muffin-live`, `muffin-monorepo`, and `muffin-repo` directories were left completely untouched.
   - All external URLs and redirects pass `AddonValidationService.validateEndpointUrl` SSRF checks; `playbackHeaders` are redacted from API responses and injected server-side only; HTML embed pages (`text/html`) are honestly rejected rather than disguised as playable video.

---

## 5. Build, Test & Performance Verification

Verified after the final edit:
- **Full Monorepo Build (`npm run build`):** Exited `0` across `@happy-happy/shared`, `@happy-happy/db`, `@happy-happy/backend`, `@happy-happy/web`, and `@happy-happy/desktop`.
- **`@happy-happy/shared` Tests:** `11` passed, `0` failed (`4` suites).
- **`@happy-happy/backend` Tests:** `57` passed, `0` failed, `1` skipped (`TEST_POSTGRES_URL not set`) across `9` suites.
- **Measured Performance Benchmarks (from test & browser runs):**
  - Warm-cache source resolution (`100x` bench): `p50 = 0.010ms`, `p95 = 0.035ms`, `p99 = 0.113ms`.
  - Multi-provider cold resolution (`10` addons): `1066.90ms`–`6856ms` (warm: `0ms`).
  - Live Internet Archive source resolution latency: `3084ms` (movie), `3219ms`–`3315ms` (TV episodes).

### Live Browser Playback Verification (`http://localhost:5173`)
1. **External Movie — `Night of the Living Dead` (`1968`, `imdb:tt0063350`):**
   - Discovered `Internet Archive (Public Domain)` (`1080p • MKV` `10075 MB` and `480p • MP4` `533 MB`).
   - Played `480p • MP4` via `/api/streaming/sessions/.../stream` (`HTTP 206`), sought from `0:33` to `23:55`, and verified smooth playback advancing to `24:01 / 1:36:36` (`662x480`, `h264`, `771 kbps`, `Buffer ahead: 38.9s`, `Dropped frames: 0`).
2. **External TV Episode — `Sherlock Holmes` (`1954`, `tvmaze:22618`) `S01E01` & `S01E02`:**
   - `S01E01` (`The Case of the Cunningham Heritage`): Resolved `113 MB` & `154 MB` `480p • MP4` variants + 2 English `.vtt` subtitle tracks (`TheCaseoftheCunninghamHeritage.autogenerated.vtt`), played smoothly with visible subtitles (`2:39` → `2:41 / 27:05`).
   - Clicked **Next Episode** → switched to `S01E02` (`The Case of Lady Beryl`), resolved `112 MB` & `153 MB` `480p • MP4` variants + updated `.vtt` subtitles, and played smoothly (`3:02 / 26:57`).

---

## 6. Remaining Limitations
- **Unauthorized Embeds Excluded:** Hardcoded `videasy` / `vidsrc` / `vidking` / `allmanga.to` scrapers from `muffin-monorepo` / `muffin-repo` are intentionally excluded.
- **External Subtitle API Keys:** `Wyzie` (`subs.wyzie.ru`) returned `HTTP 401` without an API key and `SubDL` requires `SUBDL_API_KEY`; archive/addon-bundled `.vtt`/`.srt` subtitles work out of the box via `/api/subtitles/proxy`.
- **External PostgreSQL Test:** Skipped locally (`TEST_POSTGRES_URL` not set; PGlite is active).
