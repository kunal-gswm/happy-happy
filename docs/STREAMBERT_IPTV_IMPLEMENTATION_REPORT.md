# Happy Happy — Streambert & IPTV Implementation Report

**Date:** 2026-11-29  
**Baseline:** `2e84453` (`main`)  
**Scope:** Architecture audit, deferred Streambert integration decision, complete M3U/M3U8 & XMLTV EPG IPTV backend, PGlite/Drizzle persistence, 3-panel Live TV UI, shared `CustomPlayer` Live HLS mode, security hardening, performance benchmarks, and live browser E2E verification.

---

## 1. Executive Summary & Classifications

| Capability | Classification | Evidence Summary |
| --- | --- | --- |
| **Dedicated Streambert Provider (`streambert/`)** | **NOT TESTED (Deferred)** | No Streambert server/bridge repository exists in `D:\HH` or `D:\`. Public `truelockmc/streambert` is a standalone Electron desktop client. Per project rules, no Streambert endpoints were invented; existing Stremio-compatible addon architecture (`addons/`) remains intact. |
| **M3U / M3U8 Playlist Parsing & Management** | **VERIFIED** | Implemented `M3UParser.ts`, `PlaylistService.ts`, and `IptvValidation.ts`. Supports remote URLs, local `.m3u`/`.m3u8` files, extended `#EXTINF` attributes, Unicode names, relative URLs, deduplication, and refresh preserving favorites/history. |
| **XMLTV EPG Parsing & Matching** | **VERIFIED** | Implemented `XMLTVParser.ts` and `EPGService.ts`. Supports timezone offsets (`+0530`, `+0000`, `Z`), entity decoding, `tvg-id` primary matching + name fallback, current/next program attachment, and full channel schedule lookup. |
| **PGlite / Drizzle Persistence** | **VERIFIED** | Added `iptv_playlists`, `iptv_channels`, `epg_sources`, and `epg_programs` tables + indexes in `packages/db/src/schema.ts` and `migrate.ts`. |
| **Live TV Three-Panel UI & Settings** | **VERIFIED** | Implemented `LiveTvPage.tsx` (Groups/Favorites/Recent/Search left panel, paginated Channel List center panel, EPG Timeline right panel), Sidebar `/live-tv` route, and Settings IPTV/EPG management. |
| **Shared `CustomPlayer` Live HLS Playback & Error Recovery** | **VERIFIED** | Added `isLive` mode to `CustomPlayer.tsx` (`LIVE` badge, `LIVE STREAM` label, VOD seek bar hidden, HLS live-edge sync/retry config, Prev/Next channel switching). Verified live in browser with 2 HLS channels + HTTP 500 error recovery. |
| **Security & SSRF Protection** | **VERIFIED** | Reuses SSRF/private-IP guard (`trustedLocal` required for LAN/loopback), 3-hop manual redirect validation, 15MB response cap, `authHeaders` redaction (`hasAuth: true` only), and local file extension allowlist. |
| **Large Playlist Performance (2,000 Channels + 2,000 EPG Programs)** | **VERIFIED** | M3U parse: `15.66ms`, XMLTV parse: `46.33ms`, DB ingest: `1229.5ms`, paginated SQL search + EPG attach (`limit=50`): `122.89ms`. |
| **External Third-Party Public IPTV/EPG Providers** | **NOT TESTED** | No external third-party IPTV/EPG URLs were bundled or tested; all integration and E2E checks used controlled local test servers and local files. |

---

## 2. Streambert Architecture Assessment & Decision

- Audited `D:\HH` and `D:\`: no Streambert source repository or server bridge is present.
- Public `truelockmc/streambert` is a standalone Electron desktop application rather than a remote addon/server API.
- **Decision:** Deferred a dedicated `apps/backend/src/providers/streambert/` adapter to avoid inventing unverified endpoints, while preserving the modular `apps/backend/src/providers/` layout (`addons/`, `iptv/`, etc.) so a Streambert adapter can be added cleanly if an authorized server interface becomes available.

---

## 3. IPTV & EPG Architecture

### Backend (`apps/backend/src/providers/iptv/`)
- `IptvTypes.ts`: Internal parsed M3U & XMLTV interfaces.
- `IptvValidation.ts`: SSRF-safe HTTP text fetcher (`redirect: 'manual'`, max 3 hops, 15 MB cap, 12s timeout) and local `.m3u`/`.m3u8`/`.xml`/`.xmltv` file reader.
- `M3UParser.ts`: Parses `#EXTM3U` (`url-tvg`, `x-tvg-url`), `#EXTGRP:`, `#EXTINF` (`tvg-id`, `tvg-name`, `tvg-logo`, `group-title`, `tvg-language`, `tvg-country`, `catchup`, `catchup-source`, `catchup-days`), relative URLs, Unicode names, deduplicates URLs, and skips unsafe protocols (`javascript:`, `file:`).
- `XMLTVParser.ts`: Parses `<channel>` and `<programme>` elements, decodes XML entities, and converts timezone offsets (`+0530`, `-0500`, `Z`) to UTC `Date`s.
- `EPGService.ts`: Batch-inserts EPG programs (`400` rows/batch), caches a 30-hour EPG window for `60s`, matches channels by `tvg-id` then `tvg-name`/`name`, and serves per-channel timelines.
- `PlaylistService.ts`: Manages multiple URL/file playlists, preserves `isFavorite` and `lastWatchedAt` across refreshes, redacts `authHeadersJson` (`hasAuth: true` only), and auto-loads `#EXTM3U url-tvg` when present.
- `ChannelService.ts`: Server-side filtered and paginated channel queries (`limit <= 200`), group aggregation, favorites/recent tracking, and `PlayableSource` normalization (`isLive: true`).
- `IptvProvider.ts`: Unified facade wired into `server.ts` (`/api/iptv/*`).

### Database (`packages/db/src/schema.ts`, `packages/db/src/migrate.ts`)
- `iptv_playlists`, `iptv_channels` (indexed on `playlist_id`, `group_title`, `tvg_id`, `name`), `epg_sources`, and `epg_programs` (indexed on `epg_source_id`, `(channel_id, start_time, end_time)`).

### Frontend (`apps/web/src/`)
- `LiveTvPage.tsx` (`/live-tv` in `Sidebar.tsx` and `App.tsx`): Three-panel dark neumorphic layout (Left: search, All/Favorites/Recently Watched, channel groups; Center: paginated 50-per-page channel list with logos, current/next EPG, favorite toggle, Watch button; Right: sticky EPG Program Guide timeline).
- `CustomPlayer.tsx`: Reused for Live TV (`isLive` hides VOD seek bar, shows `LIVE` badge + `LIVE STREAM` label, configures `hls.js` live sync/retries, and supports channel switching via Prev/Next controls).
- `SettingsPage.tsx`: Dedicated **IPTV Playlists (M3U / M3U8)** and **EPG Sources (XMLTV)** sections supporting URL or local file import, `Trusted Self-Hosted` flag, refresh, enable/disable, and remove.

---

## 4. Automated Test Results (`npm run build:backend && npm test`)

- **`@happy-happy/shared`**: **11 / 11 passing** (`0` failed, `0` skipped)
- **`@happy-happy/backend`**: **39 / 39 passing**, `1` skipped (`TEST_POSTGRES_URL` not set), `0` failed
- **`iptv.test.ts`** verified:
  - Extended M3U parsing, Unicode (`日本語チャンネル`), relative URLs, deduplication, and protocol filtering (`javascript:`, `file:` skipped).
  - XMLTV timezone equivalence (`+0530` vs `+0000`), entity decoding, and malformed XML rejection.
  - End-to-end URL + local file playlists, EPG current/next matching, favorites/recent persistence across playlist refresh, `authHeaders` redaction, and SSRF rejection (`trustedLocal: false`).
  - **2,000-channel / 2,000-program benchmark**:
    - M3U parse: **`15.66ms`**
    - XMLTV parse: **`46.33ms`**
    - DB batch ingest: **`1229.5ms`**
    - Paginated search + EPG attach (`limit=50`): **`122.89ms`**

---

## 5. Live Browser E2E Verification (`http://localhost:5173`)

Verified against a controlled local IPTV + XMLTV + FFmpeg HLS server (`http://127.0.0.1:41998/playlist.m3u8`):
1. **Settings**: Added `E2E IPTV` (`Trusted Self-Hosted` checked) → `"Loaded 3 channels from E2E IPTV"` and auto-loaded `E2E IPTV EPG` (`3 programs`).
2. **Live TV 3-Panel UI (`/live-tv`)**: Verified groups (`Entertainment 1`, `News 2`), search, `Favorites` toggle (`1` channel filtered), `Now:`/`Next:` program metadata, and right-hand EPG timeline (`Evening World Desk`, `Tech & Science Tonight`).
3. **Live HLS Playback**: Clicked `Watch` on `Happy News Live` → `CustomPlayer` opened with `LIVE` badge, `LIVE STREAM` label, no VOD seek bar, `hls1/master.m3u8` + `seg0.ts` returned `HTTP 200`, video frames rendered and advanced.
4. **Channel Switching**: Clicked Next in `CustomPlayer` → switched to `Happy Sci-Fi Live`, `hls2/master.m3u8` + `seg0.ts` returned `HTTP 200`, EPG updated to `Orbital Horizon`.
5. **Offline Channel Error Recovery**: Clicked `Watch` on `Offline Channel` (`HTTP 500`) → `CustomPlayer` stopped loading and displayed `"Stream error: manifestLoadError. Try retrying, switching quality, or opening in VLC."` with `Retry` and `Open in VLC`.
6. **Cleanup**: Removed test playlist and EPG source in Settings (`0` remaining).

---

## 6. Supported / Unsupported Formats & Known Limitations

- **Supported**: M3U, M3U8, Extended M3U (`tvg-*`, `group-title`, `catchup*`), XMLTV (`.xml`, `.xmltv`), Live/VOD HLS (`.m3u8`), MP4, WebM.
- **Unsupported**: MPEG-DASH (`.mpd`), `javascript:`/`file:` stream URLs, BitTorrent (`infoHash`), DRM-encrypted streams.
- **Catch-up UI**: Catch-up metadata (`catchupMode`, `catchupSource`, `catchupDays`) is parsed and persisted when advertised by a playlist; interactive timeshift playback UI for past EPG programs is not yet exposed.
- **External Providers**: Real-world external IPTV/EPG providers remain `NOT TESTED` (no third-party playlists bundled).
