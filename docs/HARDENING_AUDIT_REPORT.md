# HAPPY HAPPY — Media Engine Hardening & Audit Report

## 1. Architecture Audit

- **Metadata Discovery (`MetadataService`)**: Aggregates TMDB (optional key), TVmaze, AniList, and Internet Archive with in-memory TTL caching and provider-prefixed canonical IDs (`tmdb:movie:`, `tmdb:tv:`, `tvmaze:`, `anilist:`, `archive:`, `local:`).
- **Source Resolution (`ProviderRegistry`, `SourceResolver`)**: Queries enabled `MediaProviderAdapter` implementations (`LocalMediaProvider`, `InternetArchiveProvider`, `JellyfinProvider`), validates stream availability, and returns ranked `PlayableSource[]` + `ProviderDiagnostic[]`.
- **Media Inspection & Remuxing (`FFmpegService`, `LibraryService`)**: Uses `ffprobe` / `ffmpeg` via `execFile` (no shell interpolation) to extract resolution, codecs, bitrate, audio tracks, subtitle streams, chapters, and HDR transfer metadata, with isolated temp-dir remuxing (`-c:v copy -c:a aac`).
- **Playback & VLC (`server.ts`, `VLCIntegrationService`)**: Serves local files via HMAC-signed URLs with HTTP `206` / `416` range handling, and launches VLC safely via `spawn(..., { shell: false })`.
- **Download Manager (`DownloadService`)**: Streams authorized URLs to `.part` files with SSRF validation, disk-space checks, HTTP `Range` resume, integrity verification, atomic rename, and automatic library import.

## 2. Identified Defects Ranked by Severity

1. **HIGH — Unvalidated HTTP Range Parsing (`/api/playback/local/:fileId`)**: Out-of-bounds, malformed, and suffix `Range` headers were not validated and did not return HTTP `416 Range Not Satisfiable`.
2. **HIGH — Unrestricted Filesystem Probe (`POST /api/media/inspect-file`)**: Allowed probing arbitrary local file paths outside authorized library roots.
3. **HIGH — Unrestricted Local Target in `POST /api/vlc/launch`**: Did not verify that local file targets belong to authorized library roots or that remote HTTP(S) URLs pass SSRF validation.
4. **MEDIUM — `DownloadService.pauseDownload` State Guard**: Calling pause on an already completed/cancelled/failed download could overwrite its terminal status.
5. **MEDIUM — `SourceResolver` Missing Configurable Timeouts & Negative-Lookup Caching**: Repeated requests for unavailable titles re-queried external providers without short-lived negative caching.
6. **MEDIUM — `FFmpegService` Missing Bitrate & HDR Metadata**: `ffprobe` extraction did not capture `bit_rate` (`bitrateKbps`) or HDR transfer characteristics (`HDR10`, `HLG`, `DolbyVision`, `SDR`).

## 3. Implementation Changes

- [server.ts](file:///d:/HH/apps/backend/src/server.ts): Added strict HTTP `Range` parser supporting suffix ranges (`bytes=-N`) and returning `416 Range Not Satisfiable` (`Content-Range: bytes */totalSize`) for malformed or out-of-bounds ranges; enforced `isPathWithinRoots` on `/api/media/inspect-file` and `/api/vlc/launch` plus `assertSafeRemoteUrl` for external VLC URLs.
- [FFmpegService.ts](file:///d:/HH/apps/backend/src/services/FFmpegService.ts): Added `bitrateKbps` and `hdrFormat` (`smpte2084` -> `HDR10`, `arib-std-b67` -> `HLG`, Dolby Vision side data) extraction.
- [LibraryService.ts](file:///d:/HH/apps/backend/src/services/LibraryService.ts) & [ProviderRegistry.ts](file:///d:/HH/apps/backend/src/services/ProviderRegistry.ts): Surfaced `bitrateKbps` and `hdrFormat` on `LocalMediaFile` and `QualityVariant`, added `timeoutMs` and `healthCheck` to `MediaProviderAdapter`.
- [SourceResolver.ts](file:///d:/HH/apps/backend/src/services/SourceResolver.ts): Added per-provider `Promise.race` timeouts and 60s negative-lookup caching.
- [DownloadService.ts](file:///d:/HH/apps/backend/src/services/DownloadService.ts): Added terminal-state guard in `pauseDownload`.

## 4. Test Results

- `npm run build:shared && npm run build:backend`: **Passed**
- `npm test`: **18/18 tests passed** (`@happy-happy/shared` 6/6, `@happy-happy/backend` 12/12), including [hardening.test.ts](file:///d:/HH/apps/backend/src/hardening.test.ts) using real FFmpeg-generated 720p MKV files, SHA-256 immutability verification, HTTP `206`/`416` range checks, expired token rejection (`403`), path traversal rejection (`403`), and episodic source isolation.

## 5. Remaining Limitations

- Full-stream pause/resume integration against an external public internet server is constrained by `assertSafeRemoteUrl` (which intentionally blocks `127.0.0.1` loopback test servers in production code).
- Live TMDB API endpoints were not exercised because `TMDB_API_KEY` is not set in the local environment; TMDB code paths remain gated on `hasTmdbKey()`.
- Multi-audio stream selection inside the browser `<video>` element depends on browser HLS/MSE support; MKV files with multiple audio/subtitle tracks are best played via external VLC or remuxed MP4.
