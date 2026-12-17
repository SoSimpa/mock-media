#!/usr/bin/env bash
# Start Dagster daemon + webserver sharing DAGSTER_HOME (compose "pipeline" service).
set -euo pipefail

export DAGSTER_HOME="${DAGSTER_HOME:-/dagster_home}"
export DATABASE_PATH="${DATABASE_PATH:-/data/app.db}"
export WAREHOUSE_ROOT="${WAREHOUSE_ROOT:-/warehouse}"
export MOCK_MEDIA_SQLITE="${MOCK_MEDIA_SQLITE:-$DATABASE_PATH}"
export MOCK_MEDIA_DUCKDB="${MOCK_MEDIA_DUCKDB:-$WAREHOUSE_ROOT/mock_media.duckdb}"

mkdir -p "$DAGSTER_HOME" "$WAREHOUSE_ROOT" "$(dirname "$DATABASE_PATH")"

# Do not create an empty SQLite file here — web owns seeding on first request.
# Dagster/dbt attach is read-only; wait until the file exists if needed.
if [[ ! -f "$DATABASE_PATH" ]]; then
  echo "Waiting for SQLite at $DATABASE_PATH (start web / open http://localhost:3000)…" >&2
  for _ in $(seq 1 60); do
    [[ -f "$DATABASE_PATH" ]] && break
    sleep 2
  done
fi

MODULE="${DAGSTER_MODULE:-mock_media_pipeline.definitions}"
HOST="${DAGSTER_HOST:-0.0.0.0}"
PORT="${DAGSTER_PORT:-3001}"

cd /app/pipeline

# Prefer baked-in manifest from the image; refresh if missing (dev rebuilds).
if [[ ! -f /app/dbt/target/manifest.json ]]; then
  echo "dbt manifest missing — running deps + parse" >&2
  # Tiny placeholder is enough for dbt parse attach when web has not seeded yet.
  if [[ ! -f "$DATABASE_PATH" ]]; then
    python -c "import sqlite3; sqlite3.connect('$DATABASE_PATH').close()"
  fi
  dbt deps --project-dir /app/dbt --profiles-dir /app/dbt
  dbt parse --project-dir /app/dbt --profiles-dir /app/dbt
fi

# Daemon in background; webserver in foreground (PID 1 via exec).
dagster-daemon run -m "$MODULE" &
DAEMON_PID=$!

cleanup() {
  kill "$DAEMON_PID" 2>/dev/null || true
  wait "$DAEMON_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

exec dagster-webserver -h "$HOST" -p "$PORT" -m "$MODULE"
