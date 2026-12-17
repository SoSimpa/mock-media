# mock-media-pipeline

Python ports of Mock Media’s SQLite ETL/DQ jobs, plus helpers that drive the **dbt-duckdb** warehouse build and Parquet export.

## Setup

From the repo root (requires [uv](https://docs.astral.sh/uv/) or pip):

```bash
cd pipeline
uv sync --extra dev
# or: python -m venv .venv && source .venv/bin/activate && pip install -e ".[dev]"
```

## Commands

Prefer the npm wrappers from the repo root (`npm run etl:views`, etc.). Direct entry points:

| Entry point | Purpose |
|---|---|
| `mm-etl-views` | Incremental `view_events` → `post_stats_*` |
| `mm-dq-views` | Data-quality checks (exit 1 on failure) |
| `mm-etl-interest` | Rebuild `user_interest` + engagement counters |
| `mm-warehouse` | `dbt build` + tests + Parquet (`--partition-date`, `--full-rebuild`) |

## Tests / lint

```bash
uv run ruff check src tests
uv run pytest
```

Parity tests compare TypeScript vs Python rollups on the same synthetic SQLite fixture (Node must be available for the TS side).

Dagster orchestration and Compose/CI are **PR B / PR C** — not in this package yet.
