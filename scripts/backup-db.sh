#!/usr/bin/env bash
set -euo pipefail

if [ -z "${SUPABASE_DB_URL:-}" ]; then
  echo "Error: set SUPABASE_DB_URL (find it in Supabase → Settings → Database → Connection string → URI)"
  exit 1
fi

BACKUP_DIR="./backups"
mkdir -p "$BACKUP_DIR"
FILENAME="$BACKUP_DIR/backup_$(date +%Y%m%d_%H%M%S).sql"

pg_dump "$SUPABASE_DB_URL" --no-owner --no-privileges > "$FILENAME"
echo "Backup saved to $FILENAME"
