# Third-Party Notices & License Attributions

## Streambert (`truelockmc/streambert`)

- **Upstream Repository:** https://github.com/truelockmc/streambert
- **Version Inspected:** `2.7.0`
- **Author / Copyright:** `truelockmc` (`anonyson@proton.me`)
- **License:** GNU General Public License v3.0 (`GPL-3.0`)

### Adapted / Reused Components in Happy Happy
The following files in `apps/backend/src/providers/streambert/` incorporate and adapt logic from `truelockmc/streambert` under the terms of `GPL-3.0`:

1. `apps/backend/src/providers/streambert/StreambertSubtitleService.ts`
   - Adapted from `src/ipc/subtitles.js` (Wyzie & SubDL subtitle search, `extractFirstSubtitleFromZip` with 10 MB zip-bomb guard, and `extractSubtitleLang`).
   - Modified for TypeScript, Fastify backend integration, and Happy Happy `SubtitleTrack` normalization.
2. `apps/backend/src/providers/streambert/StreambertEpisodeMapper.ts`
   - Adapted from `src/utils/episodeMappings.js` (`EPISODE_GROUP_IDS`, `buildEpisodeGroupMap`, `applyEpisodeMapping`).
   - Modified for TypeScript and Happy Happy `MediaSourceQuery` season/episode mapping.
3. `apps/backend/src/providers/streambert/StreambertSourceProvider.ts`
   - Adapted from `src/utils/api.js` (`PLAYER_SOURCES` URL-template resolution pattern with `{id}`, `{season}`, `{episode}`, `idType`, `langParam`, `colorParam`).
   - Modified to require explicit user-configured authorized templates instead of bundling third-party embed hosters, and to implement Happy Happy's `IStreamingProvider` / `MediaProviderAdapter` interfaces.

### GPL-3.0 Compliance
- All adapted files preserve upstream copyright and `GPL-3.0` notices.
- If compiled binaries of the combined work are distributed, corresponding source code must be made available under `GPL-3.0`.
