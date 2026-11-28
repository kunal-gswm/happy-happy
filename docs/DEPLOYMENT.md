# Happy Happy — Operator Deployment & Distribution Guide

End users do **not** configure databases, API keys, FFmpeg, or backend servers. Operators deploy the centralized backend once and distribute the desktop/web clients.

## Operator-Only Environment Variables

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | Production | PostgreSQL 16 connection string (`postgresql://user:pass@host:5432/happyhappy`) |
| `JWT_SECRET` | Production | Long random secret (32+ chars) for session tokens |
| `SIGNED_URL_SECRET` | Production | Secret for HMAC-signed local media streaming URLs |
| `TMDB_API_KEY` | Optional | Enables TMDB metadata & artwork; TVmaze/AniList/IMDb/Archive work without keys |
| `CORS_ORIGIN` | Production | Allowed web origin (e.g. `https://app.happyhappy.example`) |

## Centralized Docker Deployment

```bash
cp .env.example .env
# Edit .env with production DATABASE_URL, JWT_SECRET, SIGNED_URL_SECRET, and optional TMDB_API_KEY
docker compose up -d --build
```

- Health check: `GET /api/health`
- API documentation: `GET /docs`
- Backups: `scripts/backup-db.sh` and `scripts/restore-db.sh`

## macOS Packaging & Notarization Assessment

`apps/desktop/electron-builder.yml` includes `mac` targets (`dmg`, `zip`) with `icon: assets/icon-1024.png`. Shipping to external macOS users requires an Apple Developer ID Application certificate, hardened runtime (`hardenedRuntime: true`), and `notarize` credentials (`APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`). macOS builds have not been tested on a macOS host.
