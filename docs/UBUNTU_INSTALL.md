# Ubuntu Installation Guide

## Prerequisites

- Ubuntu 22.04+ / 24.04+
- Node.js 20+ (22 LTS recommended)
- FFmpeg & FFprobe (`sudo apt install ffmpeg`)
- VLC Media Player (`sudo apt install vlc`)
- PostgreSQL 16 (or Docker Compose, or embedded local PostgreSQL)

## Quick Setup

```bash
chmod +x scripts/setup-ubuntu.sh
./scripts/setup-ubuntu.sh
```

## Running in Development

```bash
npm run dev:backend
npm run dev:web
```

## Building Desktop Packages (AppImage & DEB)

```bash
npm run package:linux --workspace=@happy-happy/desktop
```

## Production Docker Deployment

```bash
cp .env.example .env
docker compose up -d --build
```
