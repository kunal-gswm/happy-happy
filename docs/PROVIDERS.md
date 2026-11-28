# Media & Metadata Providers

## Metadata Providers

1. **TMDB API** (`TMDB_API_KEY` optional): Movies, TV series, seasons, episodes, cast, crew, directors, logos, trailers, and high-resolution posters (`original` -> `w500` -> `w342`).
2. **TVmaze API** (no key required): TV series, full seasons, episodes, episode stills, cast, and posters.
3. **AniList GraphQL API** (no key required): Anime search, trending, trailers, episodes, and high-res artwork.
4. **Internet Archive** (no key required): Public-domain and Creative Commons movies, documentaries, and shorts.

## Playable Source Providers

1. **Local Media Library** (`provider:local`): User-owned files scanned from authorized folders, streamed via signed HTTP 206 Range URLs.
2. **Internet Archive** (`provider:archive`): Real public-domain MP4/WebM streams and downloadable files with real resolutions and SRT/VTT subtitles.
3. **Jellyfin** (`provider:jellyfin`): Authorized user-owned Jellyfin server integration (`JELLYFIN_URL` + `JELLYFIN_API_KEY`).

## Jellyfin Configuration & Verification Procedure

1. Set `JELLYFIN_URL=http://your-jellyfin-host:8096` and `JELLYFIN_API_KEY=<api-key>` in `.env`.
2. Restart the backend and verify `provider:jellyfin` is enabled in **Settings → Authorized Source Providers**.
3. Search for a title present on your Jellyfin server, open its detail page, and confirm **Technical Source Diagnostics** reports `Available` with `Stream URL` pointing to `/Videos/{Id}/stream?static=true`.
4. Test playback in the internal player and seeking via HTTP `206` range requests.

Metadata availability is strictly separated from playback availability. If no enabled provider holds an authorized playable resource for a title, the Source Resolution Diagnostic Panel reports the exact status and reason.
