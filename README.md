<div align="center">

<br />

<img src="apps/web/public/brand/logo-horizontal-dark.svg" alt="Happy Happy Logo" width="340" />

### Universal Media Discovery, Streaming & Local Library Platform

*Cinematic editorial presentation meets tactile dark neumorphism — zero API keys, zero database setup, zero external dependencies.*

<p>
  <a href="https://github.com/kunal-gswm/happy-happy/releases/tag/v1.0.0">
    <img src="https://img.shields.io/badge/Release-v1.0.0-A8B9D1?style=for-the-badge&labelColor=17191D" alt="Release v1.0.0" />
  </a>
  <img src="https://img.shields.io/badge/Platform-Windows%20x64-7188A7?style=for-the-badge&labelColor=17191D" alt="Windows x64" />
  <img src="https://img.shields.io/badge/Stack-Electron%20%7C%20Fastify%20%7C%20React%2019-22262C?style=for-the-badge&labelColor=17191D" alt="Tech Stack" />
  <img src="https://img.shields.io/badge/Tests-34%2F34%20Passing-80B89B?style=for-the-badge&labelColor=17191D" alt="Tests Passing" />
</p>

[Download v1.0.0](https://github.com/kunal-gswm/happy-happy/releases/tag/v1.0.0) · [Architecture](docs/ARCHITECTURE.md) · [Release Report](docs/PHASE_8_RELEASE_REPORT.md) · [Privacy & Security](docs/PRIVACY_AND_SECURITY.md)

</div>

---

## Visual Showcase

<table>
  <tr>
    <td width="50%">
      <p align="center"><strong>Cinematic Home & Hero Discovery</strong></p>
      <img src="docs/screenshots/home.png" alt="Happy Happy Home Screen" />
    </td>
    <td width="50%">
      <p align="center"><strong>Deduplicated Search & Discover</strong></p>
      <img src="docs/screenshots/discover.png" alt="Happy Happy Discover Search" />
    </td>
  </tr>
  <tr>
    <td width="50%">
      <p align="center"><strong>Custom Media Player & Live Stats</strong></p>
      <img src="docs/screenshots/player.png" alt="Happy Happy Custom Player" />
    </td>
    <td width="50%">
      <p align="center"><strong>Neumorphic Settings & Diagnostics</strong></p>
      <img src="docs/screenshots/settings.png" alt="Happy Happy Settings & Diagnostics" />
    </td>
  </tr>
</table>

---

## Download & Install (Windows x64)

Grab either package from the [v1.0.0 Release Page](https://github.com/kunal-gswm/happy-happy/releases/tag/v1.0.0):

| Package | Type | SHA-256 |
|---|---|---|
| **`Happy Happy Setup 1.0.0.exe`** | Per-user NSIS Installer (Desktop & Start Menu shortcuts) | `2EEDDFF422F33EA28578B80A84D12C77317077C4EDEA1DA4CFCE84E10276C30D` |
| **`Happy Happy 1.0.0.exe`** | Single-file Portable Executable | `455FF36A24E9261E61EB807ABC82DA7981599308BC551FDEC7CA3D21C8D01BAD` |

> **No developer setup required.** You do **not** need Node.js, PostgreSQL, FFmpeg, FFprobe, VLC, or any API keys to install and run Happy Happy.  
> *(Note: v1.0.0 is an unsigned Windows beta build, so Windows SmartScreen may prompt on first run.)*

---

## Key Capabilities

- **Zero-Key Metadata Discovery**: Aggregates movies, TV series, anime, and public-domain films out of the box via IMDb suggestions, TVmaze, AniList, and curated Internet Archive collections (`TMDB_API_KEY` optional).
- **Canonical Deduplication & Truthful Availability**: Merges cross-provider duplicates by `tmdbId` / `imdbId` / `(title, year, type)` and strictly separates metadata from verified playable sources (`Local`, `Jellyfin`, `Public Domain`, `Unavailable`).
- **Bundled FFmpeg & FFprobe**: Ships `ffmpeg.exe` & `ffprobe.exe` inside `resources/bin/` for automatic MKV/MP4 codec inspection, HDR detection, and isolated remuxing without modifying original files.
- **Custom Video Player + Optional VLC**: Built-in HTML5 + `hls.js` player with quality switching, SRT/VTT subtitles, keyboard shortcuts, playback statistics, progress resume, and optional external VLC launching.
- **Embedded Local Database**: Uses local PostgreSQL via PGlite in `%APPDATA%` with automatic migrations and pre-migration backups — persisting watchlist, history, progress, preferences, and local library offline.
- **Hardened Security**: Desktop backend binds exclusively to `127.0.0.1:0`, blocks untrusted web origins (`corsOrigin: 'desktop'`), uses per-install random HMAC/JWT secrets, and enforces SSRF & path-traversal guards.

---

## Architecture

```text
happy-happy/
├── packages/
│   ├── shared/     # Domain contracts, branding, fuzzy search, deduplication, filename parser
│   └── db/         # Drizzle ORM PostgreSQL schema, migrations, pg + PGlite adapter
├── apps/
│   ├── backend/    # Fastify + TypeScript API, SourceResolver, FFmpeg, VLC, Download Manager
│   ├── web/        # React 19 + Vite + Tailwind CSS + Framer Motion + hls.js (lazy-split)
│   └── desktop/    # Electron 35 shell, native folder picker, electron-builder packaging
├── scripts/        # Brand PNG exporter, Ubuntu setup, production build & DB backup scripts
└── docs/           # Architecture, deployment, privacy, and Phase 8 release readiness report
```

---

## Local Development

```bash
cp .env.example .env
npm install
npm run build
```

Run the backend and web frontend in separate terminals:

```bash
npm run dev:backend
npm run dev:web
```

Run the automated test suite (`@happy-happy/shared` + `@happy-happy/backend`):

```bash
npm test
```

Package Windows NSIS installer & Portable executable:

```bash
npm run build:web
npm run package:win --workspace=@happy-happy/desktop
```

---

## Documentation

- [Architecture Overview](docs/ARCHITECTURE.md)
- [Metadata & Source Providers](docs/PROVIDERS.md)
- [Operator Deployment Guide](docs/DEPLOYMENT.md)
- [Privacy & Security](docs/PRIVACY_AND_SECURITY.md)
- [Phase 8 Release Readiness Report](docs/PHASE_8_RELEASE_REPORT.md)
- [Windows Install Guide](docs/WINDOWS_INSTALL.md) · [Ubuntu Install Guide](docs/UBUNTU_INSTALL.md)
- [Third-Party Notices & Licenses](THIRD_PARTY_NOTICES.md)
