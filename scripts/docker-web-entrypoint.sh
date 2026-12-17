#!/usr/bin/env bash
# Ensure named volumes are writable by the Next.js process (node user).
set -euo pipefail

DATA_DIR="${DATABASE_PATH:-/data/app.db}"
DATA_DIR="$(dirname "$DATA_DIR")"
WAREHOUSE_DIR="${WAREHOUSE_ROOT:-/warehouse}"

mkdir -p "$DATA_DIR" "$WAREHOUSE_DIR" /app/uploads
# Named volumes mount as root; fix ownership when we start as root.
if [[ "$(id -u)" -eq 0 ]]; then
  chown -R node:node "$DATA_DIR" "$WAREHOUSE_DIR" /app/uploads || true
  exec gosu node "$@"
fi
exec "$@"
