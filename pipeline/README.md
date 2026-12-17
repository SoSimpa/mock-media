# mock-media-pipeline

Python ports of Mock Media’s SQLite ETL/DQ jobs, **dbt-duckdb** warehouse helpers, and **Dagster** software-defined assets (schedules, retries, sensors).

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
| `npm run dagster:dev` | Local Dagster UI (`dagster dev -m mock_media_pipeline.definitions`) |

## Dagster

Definitions live in `mock_media_pipeline.definitions`. Asset order:

`views_etl` → asset check `views_dq` → dbt models → `interest_etl` → `parquet_export`

Daily partitions pass `partition_date` into dbt (`delete+insert`). `--full-refresh` only via op config `full_refresh` or `mm-warehouse --full-rebuild`. See `docs/pipeline.md`.

## Observability

Each CLI entry point and Dagster asset/check records a row in SQLite `pipeline_runs`. Inspect via `/insights` → Pipeline health (see `docs/pipeline.md`).

## Tests / lint

```bash
uv run ruff check src tests
uv run pytest
```

Parity tests compare TypeScript vs Python rollups on the same synthetic SQLite fixture (Node must be available for the TS side). `tests/test_dagster_defs.py` covers job/graph loading; `tests/test_warehouse_incremental.py` covers partition idempotency; `tests/test_pipeline_runs.py` covers run recording.

## Docker / CI

`docker compose up --build` runs web + this pipeline (Dagster webserver + daemon). See `docs/compose.md`. GitHub Actions: `.github/workflows/ci.yml`.
