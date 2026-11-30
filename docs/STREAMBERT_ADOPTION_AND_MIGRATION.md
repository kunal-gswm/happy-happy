# Streambert Adoption and Migration Report

**Target Repository:** `https://github.com/truelockmc/streambert` (`v2.7.0`, `GPL-3.0`)  
**Adopted Into:** Happy Happy (`d:\HH`)  
**Decision:** **Hybrid Option B + C** — Migrate and adapt Streambert's legally reusable streaming modules (`StreambertSubtitleService`, `StreambertEpisodeMapper`, `StreambertTemplateAdapter`) directly into Happy Happy's TypeScript monorepo (`@happy-happy/backend`), while preserving Happy Happy's Fastify API, PGlite/PostgreSQL persistence, React/Vite UI, and existing providers (`Local Media Library`, `Jellyfin`, `Internet Archive`, `Streaming Addons`, `IPTV`).

---

## 1. Complete Audit of Streambert `PLAYER_SOURCES` (`v2.7.0` — `src/utils/api.js`)

Every entry in `PLAYER_SOURCES` (`src/utils/api.js`, lines 136–297) was inspected. **None** of the 10 hardcoded third-party domains are authorized streaming APIs; all 10 are excluded from bundling, while their parameter/resolution patterns are supported cleanly for user-configured authorized sources.

| # | Identifier (`label`) | URL / Template Structure | Movie / TV Support | ID Format Required | Season / Episode Handling | Response Type | Required Headers / Session Context | Documented Interface | Authorized & Suitable? | Integrable Without Circumvention/Scraping? | Decision |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | `vidsrc` (`VidSrc`) | `https://vsembed.su/embed/movie/{id}`<br>`https://vsembed.su/embed/tv/{id}/{season}/{ep}` | Movie + TV | TMDB (`tmdb`) | Path segments `/{season}/{ep}`; query `autoplay=1`, `ds_lang` | HTML embed page (nested iframes) | Listed in `NEEDS_INTERCEPT`; requires Electron `webRequest` interception + `progressViaFrames` | Link `vsembed.su/api/` | **No** — unauthorized pirate embed aggregator | **No** — requires network interception (`webRequest`) to sniff `.m3u8` | **Excluded** |
| 2 | `vidfast` (`Vidfast`) | `https://vidfast.vc/movie/{id}`<br>`https://vidfast.vc/tv/{id}/{season}/{ep}` | Movie + TV | TMDB (`tmdb`) | Path segments `/{season}/{ep}`; query `autoPlay`, `poster`, `title`, `pip`, `theme`, `sub` | HTML embed page | Requires `cleanUserAgent: true` (strips `Electron/` UA token) | Link `vidfast.vc` | **No** — unauthorized pirate embed aggregator | **No** — HTML embed + UA spoofing | **Excluded** |
| 3 | `vidlove` (`Vidlove`) | `https://player.vidlove.cc/embed/movie/{id}`<br>`https://player.vidlove.cc/embed/tv/{id}/{season}/{ep}` | Movie + TV | TMDB (`tmdb`) | Path segments `/{season}/{ep}`; query `autoplay`, `autonext`, `tour`, `showNextEpisode`, `hideautonext`, `hidenextbutton`, `primarycolor` | HTML embed page | None documented beyond browser `<webview>` | Link `vidlove.cc/#embed` | **No** — unauthorized pirate embed aggregator | **No** — HTML embed page | **Excluded** |
| 4 | `aether` (`Aether`) | `https://aether.ist/media/tmdb-movie-{id}`<br>`https://aether.ist/media/tmdb-tv-{id}/{season}/{ep}` | Movie + TV | TMDB (`tmdb`) | Path segments `/{season}/{ep}`; no extra params | HTML embed page | Browser `<webview>` context | Link `rentry.co/aetherdomains` | **No** — unauthorized pirate embed aggregator | **No** — HTML embed page | **Excluded** |
| 5 | `vidrift` (`Vidrift`) | `https://embed.vidrift.net/embed/movie/{id}`<br>`https://embed.vidrift.net/embed/tv/{id}/{season}/{ep}` | Movie + TV (+ Anime) | TMDB (`tmdb`) | Path segments `/{season}/{ep}`; query `title`, `hide`, `brandColor`, `sub` | HTML embed page | Browser `<webview>` context | Link `vidrift.net/docs` | **No** — unauthorized pirate embed aggregator | **No** — HTML embed page | **Excluded** |
| 6 | `vidnest` (`Vidnest`) | `https://vidnest.fun/movie/{id}`<br>`https://vidnest.fun/tv/{id}/{season}/{ep}`<br>`https://vidnest.fun/anime/{anilistId}/{ep}/{lang}` | Movie + TV + Anime | TMDB (`tmdb`) / AniList (`anilist`) | Path segments `/{season}/{ep}` or `/{ep}/{sub\|dub}` | HTML embed page | Browser `<webview>` context | Link `vidnest.fun` | **No** — unauthorized pirate embed aggregator | **No** — HTML embed page | **Excluded** |
| 7 | `devideosrc` (`DeVideoSrc`) | `https://devideosrc.co/custom/movie/{id}`<br>`https://devideosrc.co/custom/serial/{id}/{season}/{ep}` | Movie + TV | IMDb (`imdb`, `tt…`) | Path segments `/{season}/{ep}`; query `autoplay=1`, `muted=0`, `color=#hex` | HTML embed page (nested iframe) | Listed in `NEEDS_INTERCEPT` + `progressViaFrames` | Link `devideosrc.co/docs` | **No** — unauthorized pirate embed aggregator | **No** — requires `webRequest` interception | **Excluded** |
| 8 | `frembed` (`Frembed`) | `https://frembed.uno/embed/movie/{id}`<br>`https://frembed.uno/embed/serie/{id}?sa={season}&epi={ep}` | Movie + TV | TMDB (`tmdb`) | Query params `?sa={season}&epi={ep}` | HTML embed page (nested iframe) | Listed in `NEEDS_INTERCEPT` + `progressViaFrames` | Link `frembed.bar/api-docs` | **No** — unauthorized pirate embed aggregator | **No** — requires `webRequest` interception | **Excluded** |
| 9 | `kinohub` (`KinoHub`) | `https://on.kinohub.vip/movie/{id}` | Movie only (`movieOnly: true`) | Kinopoisk (`kinopoisk`, via Wikidata SPARQL `P2603`) | None (movie-only) | HTML embed page (nested iframe) | Listed in `NEEDS_INTERCEPT` + `progressViaFrames` | Link `on.kinohub.vip/` | **No** — unauthorized pirate embed aggregator | **No** — requires `webRequest` interception | **Excluded** |
| 10 | `hianime` (`HiAnime`) | `https://hianime.at` (`async: true`, `resolveHiAnime` IPC) | Movie + TV (Anime) | Title / HiAnime slug | Handled via Electron main-process scraping (`resolveHiAnime`) | Scraped HTML / extractor | Electron IPC scraping (`preload.js`) | None | **No** — unauthorized anime scraping site | **No** — requires scraping & anti-bot bypass | **Excluded** |

---

## 2. Comparison Against Happy Happy's Streaming Engine

Inspected files:
- [StreambertSourceProvider.ts](../apps/backend/src/providers/streambert/StreambertSourceProvider.ts)
- [StreamingProviderRegistry.ts](../apps/backend/src/providers/streaming/StreamingProviderRegistry.ts)
- [StreamingSourceResolver.ts](../apps/backend/src/providers/streaming/StreamingSourceResolver.ts)
- [StreamingPlaybackService.ts](../apps/backend/src/providers/streaming/StreamingPlaybackService.ts)
- [StreamingSessionManager.ts](../apps/backend/src/providers/streaming/StreamingSessionManager.ts)
- [CustomPlayer.tsx](../apps/web/src/components/CustomPlayer.tsx)

### Gaps Identified & Resolved

1. **Template Expansion vs. Actual Probing (`StreambertSourceProvider.ts`):** Previously, `StreambertTemplateAdapter` expanded `{id}/{season}/{episode}` without probing the target URL. Upgraded it to probe endpoints (with SSRF redirect validation up to 3 hops), parse JSON stream manifests (`sources`/`streams`/`subtitles`), verify direct media streams (`mp4`/`webm`/`hls`) via `Content-Type`/`HEAD`/`Range`, and **honestly reject HTML embed pages (`text/html`)** (`status: 'rejected'`) instead of faking playable video.
2. **Streambert Parameter Parity & Header Security (`StreambertSourceProvider.ts` & `server.ts`):** Added support for `idType: 'imdb' | 'tmdb' | 'kinopoisk' | 'anilist'`, `movieOnly`, `extraParams`, `playbackHeaders` (redacted from `GET /api/streambert/sources` and injected server-side into `POST /api/streaming/sessions`), and `PATCH /api/streambert/sources/:id` for enable/disable controls.
3. **External MP4 Stream Proxying (`StreamingPlaybackService.ts`):** `proxySessionStream` previously called `Buffer.from(await upstream.arrayBuffer())` inside a 15-second `AbortSignal.timeout`, causing large external MP4s (e.g., 739 MB `archive.org` video) to time out. Replaced with `Readable.fromWeb(upstream.body)` chunked streaming + connection-only timeout + `Content-Range`/`Accept-Ranges`/`Content-Length` forwarding for instant HTTP `206` playback.
4. **Episodic Public-Domain TV Resolution (`ProviderRegistry.ts`):** `InternetArchiveProvider` previously skipped all episodic queries (`seasonNumber`/`episodeNumber`). Updated `buildSourceQueryFromDetail` to pass `episodeTitle` and allowed `InternetArchiveProvider` to match verified public-domain episodes only when `episodeTitle` is present and matches both show + episode title (preserving the guard against false-positive feature-film matches).
5. **Subtitle Enrichment (`MediaDetailPage.tsx`):** Wired `api.getStreambertSubtitles` (`/api/streambert/subtitles`) into `handlePlayInternal` as a best-effort enrichment when a resolved source has no embedded subtitle tracks.

---

## 3. Strategic Recommendation & GPL-3.0 Compliance

- **Recommendation:** **Hybrid Option B + C** (do not fork Streambert as an Electron-only app; keep Happy Happy's TypeScript monorepo and integrate Streambert's legal, reusable subsystems).
- **GPL-3.0 Notices:** [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) and `SPDX-License-Identifier: GPL-3.0-or-later` headers in all ported files under `apps/backend/src/providers/streambert/`.

---

## 4. Verification Results (Automated + Live Browser)

### Automated Suites (All Passing After Final Edits)
- **Full Monorepo Build (`npm run build`):** Passed (`@happy-happy/shared`, `@happy-happy/db`, `@happy-happy/backend`, `@happy-happy/web`, `@happy-happy/desktop`).
- **`@happy-happy/shared` Tests:** `11` passed, `0` failed (`4` suites).
- **`@happy-happy/backend` Tests:** `57` passed, `0` failed, `1` skipped (`TEST_POSTGRES_URL not set; skipping live external PostgreSQL test`) across `9` suites, including:
  - `Streambert Subtitle ZIP extractor & language parser`
  - `Streambert EpisodeGroupMapper maps TMDB numbering to streaming order`
  - `Streambert Template Provider & Subtitles API: probing, JSON manifest, HTML embed rejection, headers, enable/disable, persistence`

### Live Browser End-to-End Verification (`http://localhost:5173`)

1. **External Movie — `Night of the Living Dead` (1968, `imdb:tt0063350`):**
   - **Source Discovery:** `Internet Archive (Public Domain)` returned `720p • MP4` (`h264`, `aac`, `960x720`, `1077 kbps`, `739 MB`, `archive.org` URL).
   - **Playback Session & Streaming:** `POST /api/streaming/sessions` created `sess_0d92796810f45feeb38db634` (`mode: "native"`). `GET /api/streaming/sessions/.../stream` returned **HTTP `206` Partial Content**.
   - **Live Playback:** Video rendered and advanced smoothly (`0:00` → `0:14 / 1:35:51`, `Buffer ahead: 2.6s`, `Dropped frames: 0`, `POST /api/progress` `200`).
2. **External TV Episode — `Sherlock Holmes` (1954, `tvmaze:22618`) `S01E01` (`The Case of the Cunningham Heritage`):**
   - **Source Discovery:** `Internet Archive (Public Domain)` returned `480p • MP4` (`h264`, `aac`, `384x240`, `582 kbps`, `113 MB` and `154 MB` variants) plus **2 English `.vtt` subtitle tracks** proxied via `/api/subtitles/proxy`.
   - **Playback Session & Streaming:** `POST /api/streaming/sessions` created `sess_3b1a1e8113d58c158188d2bc` (`mode: "native"`). `GET /api/streaming/sessions/.../stream` returned **HTTP `206` Partial Content**.
   - **Live Playback:** Video rendered and advanced smoothly (`0:13 / 27:05`, `Buffer ahead: 48.7s`, `POST /api/progress` `200`).

---

## 5. Remaining Limitations

- **Hardcoded `PLAYER_SOURCES` Excluded:** All 10 upstream Streambert embed/scraper domains remain excluded due to copyright/authorization and `webRequest` interception requirements. Users who have authorized endpoints can register them via `POST /api/streambert/sources` (supporting JSON manifests or direct `mp4`/`webm`/`hls` streams).
- **External Subtitle API Keys:** Live `Wyzie` (`subs.wyzie.ru`) returned `HTTP 401` without an API key during browser verification, and `SubDL` requires a `subdlApiKey`. Sources with embedded/archive `.vtt`/`.srt` tracks (such as `Sherlock Holmes` `S01E01`) load subtitles via `/api/subtitles/proxy`.
- **External PostgreSQL Test:** Skipped locally (`TEST_POSTGRES_URL` not set; PGlite is active).
