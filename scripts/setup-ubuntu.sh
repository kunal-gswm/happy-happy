#!/usr/bin/env bash
set -euo pipefail

echo "=== HAPPY HAPPY Ubuntu Development Setup ==="
sudo apt-get update
sudo apt-get install -y curl git build-essential ffmpeg vlc postgresql postgresql-contrib

if ! command -v node >/dev/null 2>&1; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi

cp -n .env.example .env || true
npm install --workspaces --if-present
npm run build:shared
npm run build:db
npm run build:backend
npm run build:web
npm run build:desktop

echo "Setup complete! Run 'npm run dev:backend' and 'npm run dev:web' to start."
