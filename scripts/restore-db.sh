#!/usr/bin/env bash
set -euo pipefail
BACKUP_FILE="${1:?Usage: restore-db.sh <backup.sql>}"
psql "${DATABASE_URL:?DATABASE_URL must be set}" < "$BACKUP_FILE"
echo "Database restored from $BACKUP_FILE"
