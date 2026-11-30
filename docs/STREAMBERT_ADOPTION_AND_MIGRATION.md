# Streambert Adoption and Migration Report

**Target Repository:** `https://github.com/truelockmc/streambert` (`v2.7.0`, `GPL-3.0`)  
**Adopted Into:** Happy Happy (`d:\HH`)  
**Decision:** **Hybrid Option B + C** — Migrate and adapt Streambert's legally reusable streaming modules (`StreambertSubtitleService`, `StreambertEpisodeMapper`, `StreambertTemplateAdapter`) directly into Happy Happy's TypeScript monorepo (`@happy-happy/backend`), while preserving Happy Happy's Fastify API, PGlite/PostgreSQL persistence, React/Vite UI, and existing providers (`Local Media Library`, `Jellyfin`, `Internet Archive`, `Streaming Addons`, `IPTV`).

---

## 1. Strategic Evaluation: Options A, B, and C

| Criterion | Option A: Fork & Rebrand Streambert | Option B: Migrate Streambert Subsystem into Happy Happy | Option C: Preserve Happy Happy & Integrate Streambert |
| :--- | :--- | :--- | :--- |
| **Functional Completeness** | High for ad-hoc third-party embeds, anime scraping, and Electron downloads; lacks Happy Happy's IPTV/XMLTV EPG, Jellyfin, local MKV FFprobe/remuxing, and signed HTTP 206 streaming. | High when combined with Happy Happy's existing providers, metadata normalization, and `SourceResolver` pipeline. | Moderate if treated only as an external adapter; high when Streambert's subtitle/episode/template modules are ported natively. |
| **Code Reuse** | 100% of Streambert, 0% of Happy Happy's existing monorepo, PGlite DB, IPTV, or web UI. | Reuses actual Streambert logic (`src/ipc/subtitles.js`, `src/utils/episodeMappings.js`, `PLAYER_SOURCES` template model) in TypeScript. | Reuses Happy Happy's full stack and integrates Streambert capabilities cleanly behind `ProviderRegistry`. |
| **Architecture Compatibility** | Poor for web/API deployment: Streambert is tightly coupled to Electron `BrowserWindow`, `<webview>` DOM interception, and local IPC (`preload.js`). | Strong: porting pure Node/TypeScript modules into `apps/backend/src/providers/streambert/` fits Fastify + `ProviderRegistry` + PGlite/Postgres. | Strong: keeps `MediaProviderAdapter`, `SourceResolver`, `CustomPlayer`, and React frontend intact. |
| **Maintenance Cost** | High: maintaining an Electron-only fork with brittle scraper/embed hoster breakage (`vsembed.su`, `vidfast.vc`, `allmanga.to`). | Low–Moderate: clean TypeScript modules with unit/integration tests and no Electron `<webview>` dependency in the backend. | Low: single unified monorepo (`shared`, `db`, `backend`, `web`, `desktop`). |
| **Security** | Low in upstream: `<webview>` loading arbitrary third-party ad/popup embed pages and unvalidated external URLs. | High: all ported Streambert providers run behind Happy Happy's `assertSafeRemoteUrl` SSRF guard, response size limits, and explicit `trustedLocal` opt-in. | High: preserves Happy Happy's auth, header redaction, signed stream URLs, and SSRF protection. |
| **Performance** | Electron + hidden `<webview>` memory overhead per stream resolution. | Fast: direct `fetch` / in-memory ZIP extraction (10 MB zip-bomb cap) and cached `ProviderRegistry` resolution. | Fast: shares `SourceResolver` caching and request coalescing. |
| **GPL-3.0 Obligations** | Entire forked repository remains `GPL-3.0`. | Adopted/derivative files and combined distribution must comply with `GPL-3.0` (copyright notices, license notice, source availability). | Same `GPL-3.0` compliance requirement for any derivative code shipped inside Happy Happy. |

### Concrete Recommendation

**Adopt Hybrid Option B + C.**

1. **Do not fork and rebrand Streambert (Option A):** Forking would discard Happy Happy's web app, Fastify backend, PGlite/PostgreSQL database, local library scanner/remuxer, Jellyfin integration, IPTV/XMLTV engine, and `ArchiveMatcher` / deduplication pipeline, while inheriting Electron `<webview>` coupling and unauthorized third-party embed hosters.
2. **Migrate and integrate Streambert's reusable modules into Happy Happy (Options B + C):**
   - Port Streambert's subtitle search & ZIP extractor (`src/ipc/subtitles.js` → `StreambertSubtitleService.ts`).
   - Port Streambert's TMDB episode-group mapper (`src/utils/episodeMappings.js` → `StreambertEpisodeMapper.ts`).
   - Port Streambert's URL-template player source model (`PLAYER_SOURCES` in `src/utils/api.js` → `StreambertTemplateAdapter` in `StreambertSourceProvider.ts`) for **user-configured authorized sources** rather than hardcoded pirate embed domains.

---

## 2. Functionality Mapping

| Capability | Streambert (`v2.7.0`) | Happy Happy (`d:\HH`) | Adoption Outcome |
| :--- | :--- | :--- | :--- |
| **Discovery & Metadata** | TMDB via Electron renderer | TMDB / TVMaze / Internet Archive + `deduplicateMediaResults` | Kept Happy Happy's normalized discovery pipeline. |
| **Playback Sources** | Hardcoded `PLAYER_SOURCES` + `<webview>` HLS sniffing | `ProviderRegistry` (`Local`, `Jellyfin`, `Internet Archive`, `Addons`, `IPTV`) | Added `StreambertTemplateAdapter` (`type: 'streambert'`) for user-configured authorized URL templates (`{id}`, `{season}`, `{episode}`). |
| **Subtitles** | Wyzie (`subs.wyzie.ru`, `sub.wyzie.io`), SubDL (`api.subdl.com`), ZIP extraction | `SubtitleService` (SRT→VTT) | Ported `StreambertSubtitleService` + exposed `GET /api/streambert/subtitles`. |
| **Episode Group Mapping** | `EPISODE_GROUP_IDS`, `buildEpisodeGroupMap`, `applyEpisodeMapping` | Standard season/episode numbers | Ported `StreambertEpisodeMapper.ts` for anime/split-cour TMDB episode mapping. |
| **Live TV / Local Media** | Not present | M3U/XMLTV IPTV + local FFprobe/FFmpeg/VLC | Preserved in Happy Happy. |
| **Unauthorized Embeds** | `vsembed.su`, `vidfast.vc`, `allmanga.to`, etc. | Explicitly excluded | **Excluded** to respect copyright and security boundaries. |

---

## 3. GPL-3.0 Compliance Plan

Because `truelockmc/streambert` is licensed under **GNU General Public License v3.0 (`GPL-3.0`)**:

1. **Attribution & Notices:** Created [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) documenting upstream repository (`https://github.com/truelockmc/streambert`, `v2.7.0`), original author/copyright notice, `GPL-3.0` license terms, and the list of adapted files.
2. **Per-File Headers:** Added `SPDX-License-Identifier: GPL-3.0-or-later` and adaptation notices to:
   - [StreambertSubtitleService.ts](../apps/backend/src/providers/streambert/StreambertSubtitleService.ts)
   - [StreambertEpisodeMapper.ts](../apps/backend/src/providers/streambert/StreambertEpisodeMapper.ts)
   - [StreambertSourceProvider.ts](../apps/backend/src/providers/streambert/StreambertSourceProvider.ts)
3. **Excluded Content:** No proprietary/unauthorized pirate streaming domains or scraped embed scripts from Streambert were bundled.

---

## 4. Components Ported & Wired

1. **[StreambertSubtitleService.ts](../apps/backend/src/providers/streambert/StreambertSubtitleService.ts)**
   - `extractFirstSubtitleFromZip(buf)`: Pure-Node ZIP central/local entry parser supporting stored (`0`) and deflate (`8`) entries with a 10 MB decompressed size guard against zip bombs.
   - `extractSubtitleLang(rawUrl)`: Extracts 2–3 letter language codes from subtitle filenames/URLs.
   - `StreambertSubtitleService.searchSubtitles(...)`: Queries Wyzie (`subs.wyzie.ru` / `sub.wyzie.io`) and SubDL (`api.subdl.com`) safely.
2. **[StreambertEpisodeMapper.ts](../apps/backend/src/providers/streambert/StreambertEpisodeMapper.ts)**
   - `EPISODE_GROUP_IDS`, `buildEpisodeGroupMap(groupData)`, and `applyEpisodeMapping(season, episode, groupMap)`.
3. **[StreambertSourceProvider.ts](../apps/backend/src/providers/streambert/StreambertSourceProvider.ts)**
   - `StreambertTemplateAdapter implements MediaProviderAdapter`: Resolves movie and TV streams from user-configured authorized templates (`{id}`, `{season}`, `{episode}`), validates `idType` (`imdb` | `tmdb`), enforces `assertSafeRemoteUrl` unless `trustedLocal: true`, and integrates directly with `ProviderRegistry` and `SourceResolver`.
4. **[server.ts](../apps/backend/src/server.ts)**
   - Startup hydration of persisted `type: 'streambert'` rows from `media_providers` into `providerRegistry`.
   - API endpoints:
     - `GET /api/streambert/subtitles`
     - `GET /api/streambert/sources`
     - `POST /api/streambert/sources`
     - `DELETE /api/streambert/sources/:id`
5. **[streambert_adoption.test.ts](../apps/backend/src/streambert_adoption.test.ts)**
   - Automated test suite covering ZIP subtitle extraction, episode group mapping, template persistence/resolution (movie & TV), SSRF guard, and `/api/streambert/subtitles`.

---

## 5. Verification & Test Results

Verified after the final edits:

- **Full Monorepo Build (`npm run build`):** Exited with code `0` across `@happy-happy/shared`, `@happy-happy/db`, `@happy-happy/backend`, `@happy-happy/web`, and `@happy-happy/desktop`.
- **Shared Test Suite (`npm test --workspace=@happy-happy/shared`):** `11` passed, `0` failed (`4` suites).
- **Backend Test Suite (`npm test --workspace=@happy-happy/backend`):** `57` passed, `0` failed, `1` skipped (`TEST_POSTGRES_URL not set; skipping live external PostgreSQL test`) across `9` suites, including:
  - `Streambert Subtitle ZIP extractor & language parser`
  - `Streambert EpisodeGroupMapper maps TMDB numbering to streaming order`
  - `Streambert Template Provider & Subtitles API: persistence, movie/TV resolution, SSRF guard`
- **Live Server Check:** Restarted `@happy-happy/backend` on `http://127.0.0.1:4000` and verified `GET /api/health` (`status: "ok"`) and `GET /api/streambert/sources` (`{"sources":[]}`).

---

## 6. Remaining Limitations

- **No Bundled Unauthorized Streaming Hosters:** Streambert's hardcoded pirate embed domains are intentionally excluded; users must configure their own authorized `streambert` template URLs, Stremio-compatible addons, Jellyfin, Local Media Library, IPTV, or Internet Archive sources.
- **External Subtitle APIs:** Live Wyzie/SubDL subtitle lookups depend on outbound network availability and optional user-provided API keys.
- **External PostgreSQL Test:** The PostgreSQL integration test was skipped locally because `TEST_POSTGRES_URL` is not configured in this environment (the app runs on PGlite by default).
