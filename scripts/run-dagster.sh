#!/usr/bin/env bash
# One-command local Dagster UI for Mock Media pipeline assets.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="${HOME}/.local/bin:${PATH}"
export DAGSTER_HOME="${DAGSTER_HOME:-$ROOT/pipeline/.dagster_home}"
mkdir -p "$DAGSTER_HOME"
# Default UI on 3001 so Next.js can keep 3000.
PORT="${DAGSTER_PORT:-3001}"
HOST="${DAGSTER_HOST:-127.0.0.1}"

cd "$ROOT/pipeline"
if command -v uv >/dev/null 2>&1; then
  exec uv run dagster dev -m mock_media_pipeline.definitions -h "$HOST" -p "$PORT"
fi
if [[ -x ".venv/bin/dagster" ]]; then
  exec .venv/bin/dagster dev -m mock_media_pipeline.definitions -h "$HOST" -p "$PORT"
fi
echo "Install uv (https://docs.astral.sh/uv/) or create pipeline/.venv with pip install -e '.[dev]'" >&2
exit 1
