#!/usr/bin/env bash
set -euo pipefail
BACKUP_FILE="${1:-happyhappy_backup_$(date +%Y%m%d_%H%M%S).sql}"
pg_dump "${DATABASE_URL:?DATABASE_URL must be set}" > "$BACKUP_FILE"
echo "Backup saved to $BACKUP_FILE"
