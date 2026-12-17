# Python data pipeline (PR A)

Local SQLite rollups and the analytics warehouse are driven from the **`pipeline/`** Python package. Dagster orchestration and Docker Compose land in later PRs (B/C) — only a stub hook exists here.

## Layout

| Path | Role |
|---|---|
| `pipeline/` | `mock-media-pipeline` (uv / pip, pinned lockfile) |
| `pipeline/src/mock_media_pipeline/` | `etl_views`, `dq_views`, `etl_interest`, `warehouse`, CLI |
| `pipeline/tests/` | unit + **TS↔Python parity** on synthetic SQLite |
| `dbt/` | dbt-duckdb project (staging → dims → facts) |
| `notebooks/parquet_analysis.ipynb` | Parquet exploration |
| `scripts/run-python.sh` | npm → uv console scripts |

## Setup

```bash
# Node app (unchanged)
npm ci

# Python pipeline
cd pipeline
uv sync --extra dev
# or: python -m venv .venv && source .venv/bin/activate && pip install -e ".[dev]"
```

## npm wrappers (Python by default)

| Script | Python entry | Legacy TS |
|---|---|---|
| `npm run etl:views` | `mm-etl-views` | `etl:views:ts` |
| `npm run dq:views` | `mm-dq-views` | `dq:views:ts` |
| `npm run etl:interest` | `mm-etl-interest` | `etl:interest:ts` |
| `npm run warehouse:build` | `mm-warehouse` (dbt + Parquet) | `warehouse:build:ts` |

Also: `npm run pipeline:lint`, `npm run pipeline:test`, `npm run dbt:build`.

## SQLite ETL contracts (parity with TS)

Python writes the **same tables/columns** as `lib/etl-views.ts`, `lib/dq-views.ts`, `lib/etl-interest.ts`:

- `post_stats_daily` / `post_stats_lifetime` via watermark on `(ingested_at, event_id)` (`pipeline='views'`)
- Dirty `(post_id, day)` full recompute; `--rebuild` clears rollups
- `user_interest` DELETE+INSERT with like/repost/comment weights; engagement counters on lifetime

Parity tests: `pipeline/tests/test_parity_ts_python.py`.

## Warehouse

See [`docs/warehouse.md`](warehouse.md). Flow: attach SQLite → dbt staging/marts → tests → Parquet export.

Incremental facts (`fact_post_views`, `fact_engagement`) use DuckDB `delete+insert` (not `merge`). Optional `--partition-date=YYYY-MM-DD` rebuilds one day; default incremental uses watermarks. **`--full-refresh` only** with `npm run warehouse:build -- --full-rebuild`.

## Orchestration (deferred)

`mock_media_pipeline.orchestration` is a **stub** describing the intended step order. Full Dagster assets/schedules/UI → **PR B**. Compose + CI gates → **PR C**.

## Never commit

`.env.local`, `data/`, `*.db`, `uploads/`, `warehouse/out/`, `warehouse/*.duckdb`, `pipeline/.venv/`, `dbt/target/`, `dbt/logs/`, `dbt/dbt_packages/`.
