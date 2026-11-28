# Happy Happy

**Happy Happy** is a zero-configuration, local-first universal media streaming and personal library management platform for Windows desktop and the web, featuring a dark neumorphic + cinematic OTT interface.

## Download (Windows x64)

Download the latest release from [GitHub Releases](https://github.com/kunal-gswm/happy-happy/releases/tag/v1.0.0):

- **`Happy Happy Setup 1.0.0.exe`** — Per-user Windows installer (no administrator permissions, Node.js, FFmpeg, PostgreSQL, or API keys required)
- **`Happy Happy 1.0.0.exe`** — Portable Windows executable

> **Note**: Windows v1.0.0 is currently an unsigned beta build, so Windows SmartScreen may show a prompt on first launch.

## Features

- **Zero-Configuration Desktop Experience**: Embedded Fastify backend, local PGlite PostgreSQL database in `%APPDATA%`, and bundled FFmpeg/FFprobe binaries.
- **Keyless Metadata Discovery**: Works out of the box with IMDb suggestions, TVmaze, AniList, and curated Internet Archive public-domain catalogs (`TMDB_API_KEY` optional).
- **Local Media Library**: Native OS folder picker, automatic filename/FFprobe metadata parsing, MP4 & MKV inspection, isolated remuxing, and HTTP `206`/`416` byte-range streaming.
- **Built-In Custom Player & Optional VLC**: HTML5 + `hls.js` player with quality selection, subtitles (SRT/VTT), playback stats, keyboard shortcuts, progress resume, and optional external VLC launch.
- **Download Manager**: Authorized downloads with HTTP Range pause/resume, integrity verification, and automatic library import.
- **Security & Privacy**: Strict desktop CORS isolation, per-install local secrets, HMAC-signed local playback URLs, SSRF protection, and path-traversal guards.

## Monorepo Structure

```text
packages/
  shared/        # Canonical types, branding, fuzzy search, deduplication, filename parser
  db/            # Drizzle ORM PostgreSQL schema, migrations, pg + PGlite connection manager
apps/
  backend/       # Modular Fastify + TypeScript API & OpenAPI docs (/docs)
  web/           # React + Vite + Tailwind CSS + Framer Motion + hls.js frontend
  desktop/       # Electron shell + electron-builder packaging (Windows NSIS/Portable, Linux, macOS)
```

## Local Development

### Prerequisites
- Node.js 20+ (22+ recommended)
- npm 10+

### Setup & Run

```bash
cp .env.example .env
npm install
npm run build
```

Start the backend and web frontend in separate terminals:

```bash
npm run dev:backend
npm run dev:web
```

Run the automated test suite:

```bash
npm test
```

## Packaging (Windows)

```bash
npm run build:web
npm run package:win --workspace=@happy-happy/desktop
```

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Providers & Jellyfin Setup](docs/PROVIDERS.md)
- [Operator Deployment Guide](docs/DEPLOYMENT.md)
- [Privacy & Security](docs/PRIVACY_AND_SECURITY.md)
- [Windows Installation Guide](docs/WINDOWS_INSTALL.md)
- [Ubuntu Installation Guide](docs/UBUNTU_INSTALL.md)
- [Phase 8 Release Readiness Report](docs/PHASE_8_RELEASE_REPORT.md)
- [Third-Party Notices](THIRD_PARTY_NOTICES.md)
