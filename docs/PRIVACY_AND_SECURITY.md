# Happy Happy — Privacy & Security Architecture

## Data Handled Locally
- Watchlist, watch history, playback progress, preferences, and scanned local media file metadata are stored locally in the OS application data directory (`%APPDATA%\@happy-happy\desktop\pglite` on Windows, `~/.config/@happy-happy/desktop/pglite` on Linux).
- Local media files are never uploaded, moved, or modified; FFmpeg remuxing writes only to an isolated temporary cache directory.

## Data Transmitted to Backend / Metadata Providers
- Search queries and media identifiers (`tmdbId`, `imdbId`, `tvmazeId`, `anilistId`) are sent to the backend to fetch public metadata and artwork.
- No personal data, local file paths, or library contents are transmitted to external metadata providers.
- Diagnostics (`GET /api/diagnostics/search`) and cache invalidation (`POST /api/cache/invalidate`) are restricted to authenticated or loopback requests and never log API keys or authorization headers.
