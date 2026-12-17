#!/usr/bin/env bash
# Thin wrapper: run a pipeline console script via uv (or local .venv).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="${HOME}/.local/bin:${PATH}"
CMD="${1:?usage: run-python.sh <mm-etl-views|mm-dq-views|mm-etl-interest|mm-warehouse> [...]}"
shift
cd "$ROOT/pipeline"
if command -v uv >/dev/null 2>&1; then
  exec uv run "$CMD" "$@"
fi
if [[ -x ".venv/bin/$CMD" ]]; then
  exec ".venv/bin/$CMD" "$@"
fi
echo "Install uv (https://docs.astral.sh/uv/) or create pipeline/.venv with pip install -e '.[dev]'" >&2
exit 1
