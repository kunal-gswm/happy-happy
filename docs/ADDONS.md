# Streaming Addons Setup Guide (Stremio / Streambert-Compatible)

Happy Happy supports modular HTTP streaming addons compatible with the standard Stremio/Streambert-style addon manifest and stream protocol (`manifest.json`, `/stream/{type}/{id}.json`, `/subtitles/{type}/{id}.json`, `/catalog/{type}/{id}.json`).

## Architecture
Implemented in `apps/backend/src/providers/addons/`:
- `AddonTypes.ts`: Zod schemas for manifests, streams, and subtitles.
- `AddonValidationService.ts`: SSRF protection, redirect validation, 2 MB response size cap, 5s–6s timeouts, and format/resolution extraction.
- `AddonManifestService.ts`: Manifest normalization and capability checks.
- `AddonCatalogService.ts`: Optional catalog fetching.
- `AddonStreamService.ts`: Stream & subtitle resolution, deduplication, and 2-minute response caching.
- `AddonRegistry.ts`: Persistent addon management in PostgreSQL/PGlite (`media_providers` table) and dynamic registration into `ProviderRegistry`.

## Configuring an Addon
1. Open **Settings → Show Advanced Integrations & Diagnostics**.
2. Under **Streaming Addons**, paste your addon's `manifest.json` URL.
3. Check **Trusted Self-Hosted** only if the addon runs on your local network or `127.0.0.1` (otherwise private-network SSRF protection blocks private IPs by default).
4. Click **Add Addon**, then **Test** to verify connectivity.

## Security Guarantees
- Addon credentials (`authHeaders`) are stored server-side and never returned to the React renderer.
- `javascript:`, `file:`, and `magnet:` stream URLs are rejected.
- All responses are size-limited (2 MB) and timeout-bounded.
