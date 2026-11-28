#!/usr/bin/env bash
set -euo pipefail

echo "=== Building HAPPY HAPPY Production Artifacts ==="
npm ci --workspaces --if-present
npm run build:shared
npm run build:db
npm run build:backend
npm run build:web
npm run build:desktop
npm test
echo "Production build and tests completed successfully."
