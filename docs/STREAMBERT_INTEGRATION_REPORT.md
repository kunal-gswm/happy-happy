# Streambert Integration Investigation & Assessment Report

**Date:** 2026-11-29  
**Target Repository Investigated:** `https://github.com/truelockmc/streambert` (`v2.7.0`)  
**Status:** **BLOCKED / NOT IMPLEMENTED** (due to architecture coupling, GPL-3.0 licensing, and unauthorized third-party embed/scraping sources)

---

## 1. Repository Investigation & Architecture (`truelockmc/streambert`)

Cloned and inspected `https://github.com/truelockmc/streambert` (`package.json`, `LICENSE`, `README.md`, `index.js`, `src/utils/api.js`, `src/ipc/player.js`, `src/ipc/subtitles.js`, `src/utils/subtitles.js`, `src/pages/MoviePage.jsx`).

### Key Files & Findings
- **`package.json` & `LICENSE`**:
  - Streambert `v2.7.0` is an Electron (`^45.2.1`) + React (`^18.2.0`) + Vite (`^7.3.1`) desktop app licensed under **GPL-3.0**.
- **Metadata (`src/utils/api.js`)**:
  - Uses TMDB (`/3` API with a user-supplied TMDB Read Access Token) and AniList GraphQL (`isAnimeContent`).
- **Movie & TV Stream Resolution (`PLAYER_SOURCES` in `src/utils/api.js`, `src/pages/MoviePage.jsx`, `index.js`, `src/ipc/player.js`)**:
  - Streambert has **no** backend stream-resolution API, **no** Stremio-compatible addon manifest/stream endpoint, and **no** standalone library returning direct `.mp4`/`.m3u8` URLs.
  - `PLAYER_SOURCES` maps TMDB/IMDb IDs to third-party HTML embed pages (`vsembed.su/embed/movie/${id}`, `vidfast.vc/movie/${id}`, `player.vidlove.cc/embed/movie/${id}`, `aether.ist/media/tmdb-movie-${id}`, `embed.vidrift.net/embed/movie/${id}`, `vidnest.fun/movie/${id}`, `devideosrc.co/custom/movie/${id}`, etc.).
  - `MoviePage.jsx` / `TVPage.jsx` renders those external embed webpages inside an Electron `<webview>`/`<iframe>`, blocks ad/tracker domains via `session.webRequest` (`BLOCKED_HOSTS` in `index.js`), and intercepts `.m3u8` requests + `Referer`/`User-Agent` headers at runtime (`rememberStreamMeta` in `src/ipc/player.js`).
- **Anime (`src/ipc/hianime.js`, `README.md`)**:
  - Scrapes `allmanga.to` directly (per `README.md`: *"Media Files for Animes are scraped from AllManga.to (i stole this mechanic from ani-cli)"*).
- **Subtitles (`src/ipc/subtitles.js`, `src/utils/subtitles.js`)**:
  - Queries SubDL and Wyzie subtitle services.

---

## 2. Evaluation of Integration Options (A–D)

| Option | Feasibility & Blocker Assessment |
| --- | --- |
| **Option A: Reusable Streambert Modules** | **Not Viable.** Streambert's stream "resolution" is just constructing third-party embed URLs (`PLAYER_SOURCES`) and sniffing `.m3u8` requests from an Electron `<webview>`, plus scraping `allmanga.to`. Importing this code would also impose **GPL-3.0** copyleft obligations and violate Happy Happy's rules against scraping unrelated streaming websites and bundling unauthorized copyrighted sources. |
| **Option B: Local Streambert Service** | **Not Viable.** Streambert does not expose an HTTP/IPC stream-resolution server; its networking relies on an interactive Electron `<webview>` loading third-party embed pages. |
| **Option C: Controlled Adapter / Fork** | **Blocked by Compliance & Licensing.** Adapting `PLAYER_SOURCES` or `allmanga.to` scraping would directly embed unauthorized copyrighted embed hosters and website scraping, which is explicitly prohibited. |
| **Option D: Browser / Electron `<webview>` Integration** | **Blocked.** Loading third-party ad-supported embed hosters in a `<webview>` to sniff `.m3u8` streams is brittle scraping of unauthorized sites and is explicitly disallowed. |

---

## 3. Compatibility, Licensing & Security Blockers

1. **Unauthorized Third-Party Sources**: All built-in Streambert video sources (`PLAYER_SOURCES` embed hosters and `allmanga.to` scraping) point to unauthorized third-party streaming sites rather than user-owned or authorized media APIs.
2. **GPL-3.0 Licensing**: `truelockmc/streambert` is licensed under `GPL-3.0`, preventing direct code reuse inside Happy Happy without relicensing obligations.
3. **No Standalone Stream API**: Streambert exposes no HTTP/JSON stream endpoint that Happy Happy's `ProviderRegistry` can query without running a Chromium `<webview>` + `webRequest` sniffer.

---

## 4. Current Status in Happy Happy

- **Streambert Integration**: **NOT IMPLEMENTED / BLOCKED** (no endpoints invented, no unauthorized embed/scraping added).
- **Existing Authorized Providers Preserved**:
  - `Streaming Addons` (`apps/backend/src/providers/addons/`) — ready for any authorized Stremio-compatible HTTP addon manifest URL configured in **Settings → Streaming Addons**.
  - `My Library` (local MP4/MKV/WebM), `Jellyfin`, `Internet Archive` (with Phase 12 confidence matcher), and `Live TV (IPTV + XMLTV EPG)`.
