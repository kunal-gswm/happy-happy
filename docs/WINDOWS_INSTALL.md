# Windows 10/11 Installation Guide

## Prerequisites

- Windows 10 or Windows 11 (64-bit)
- Node.js 20+ (22 LTS recommended)
- FFmpeg & FFprobe on `PATH` (e.g. `winget install Gyan.FFmpeg`)
- VLC Media Player (`winget install VideoLAN.VLC`)

## Setup & Build

```powershell
copy .env.example .env
npm install --workspaces --if-present
npm run build
```

## Running in Development

```powershell
npm run dev:backend
npm run dev:web
```

## Building Windows Installer (NSIS)

```powershell
npm run package:win --workspace=@happy-happy/desktop
```
