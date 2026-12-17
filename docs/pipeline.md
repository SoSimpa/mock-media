# Python data pipeline + Dagster

Local SQLite rollups and the analytics warehouse are driven from the **`pipeline/`** Python package. **Dagster** orchestrates the asset graph (views ETL → DQ checks → dbt → interest ETL → Parquet). **Docker Compose** + **GitHub Actions** gates: see [`compose.md`](compose.md) and `.github/workflows/ci.yml`.

## Layout

| Path | Role |
|---|---|
| `pipeline/` | `mock-media-pipeline` (uv / pip, pinned lockfile) |
| `pipeline/src/mock_media_pipeline/` | ETL/DQ/warehouse + **Dagster Definitions** |
| `pipeline/tests/` | unit + TS↔Python parity + **Dagster job defs** |
| `dbt/` | dbt-duckdb project (staging → dims → facts) |
| `notebooks/parquet_analysis.ipynb` | Parquet exploration |
| `scripts/run-python.sh` | npm → uv console scripts |
| `scripts/run-dagster.sh` | `npm run dagster:dev` → Dagster UI |

## Setup

```bash
# Node app (unchanged)
npm ci

# Python pipeline (+ Dagster)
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
| `npm run dagster:dev` | Dagster UI on `:3001` | — |

Also: `npm run pipeline:lint`, `npm run pipeline:test`, `npm run dbt:build`.

## Dagster asset graph

Daily partitions (backfills) · daily schedule `0 6 * * *` America/Detroit · retry policy (2× / 10s) · `FreshnessPolicy` (~36h) · optional `views_lag_sensor` (stopped by default).

```
views_etl ──[asset check views_dq]──► dbt models ──► interest_etl ──► parquet_export
```

- **views_etl** — watermark incremental rollups (`post_stats_*`)
- **views_dq** — blocking SQLite DQ (same as `mm-dq-views`)
- **dbt** — `dagster-dbt` `dbt build` with `--vars partition_date=<partition>` (DuckDB `delete+insert`). `--full-refresh` only when op config `full_refresh=true` (or `mm-warehouse --full-rebuild`)
- **interest_etl** — `user_interest` + engagement counters
- **parquet_export** — DuckDB → `warehouse/out/*.parquet` + reconciliation

```bash
npm run dagster:dev
# open http://127.0.0.1:3001 — materialize mock_media_daily for today's partition
```

`DAGSTER_HOME` defaults to gitignored `pipeline/.dagster_home/`. Override with `DAGSTER_HOME` / `DAGSTER_PORT`.

Screenshots: [`docs/img/dagster-asset-graph.png`](img/dagster-asset-graph.png) · [`docs/img/dagster-run.png`](img/dagster-run.png).

## SQLite ETL contracts (parity with TS)

Python writes the **same tables/columns** as `lib/etl-views.ts`, `lib/dq-views.ts`, `lib/etl-interest.ts`:

- `post_stats_daily` / `post_stats_lifetime` via watermark on `(ingested_at, event_id)` (`pipeline='views'`)
- Dirty `(post_id, day)` full recompute; `--rebuild` clears rollups
- `user_interest` DELETE+INSERT with like/repost/comment weights; engagement counters on lifetime

Parity tests: `pipeline/tests/test_parity_ts_python.py`. Dagster graph tests: `pipeline/tests/test_dagster_defs.py`.

## Warehouse

See [`docs/warehouse.md`](warehouse.md). Flow: attach SQLite → dbt staging/marts → tests → Parquet export. Prefer the Dagster graph for the full path; `npm run warehouse:build` still runs dbt + Parquet in one CLI.

Incremental facts (`fact_post_views`, `fact_engagement`) use DuckDB `delete+insert` (not `merge`). Optional `--partition-date=YYYY-MM-DD` / Dagster partition key rebuilds one day; default CLI incremental uses watermarks. **`--full-refresh` only** with `npm run warehouse:build -- --full-rebuild` or Dagster op config `full_refresh`.

## Docker Compose + CI

```bash
docker compose up --build   # web :3000 · Dagster :3001 · shared SQLite/warehouse volumes
```

Seeding and volume details: [`compose.md`](compose.md). CI (`.github/workflows/ci.yml`) runs Node lint/tsc/unit + Playwright smoke/mobile-critical, plus Python ruff/pytest (parity + Dagster defs), synthetic seed, DQ, and dbt build.

## Pipeline observability

Every CLI step (`mm-etl-views`, `mm-dq-views`, `mm-etl-interest`, `mm-warehouse`) and Dagster asset/check writes a row to SQLite **`pipeline_runs`**:

| Column | Meaning |
|---|---|
| `id` | Run id (`pr_…`) |
| `job_name` / `asset_key` | Logical step + Dagster asset key |
| `started_at` / `ended_at` / `duration_ms` | Timing |
| `rows_in` / `rows_out` | Events processed / rows touched (step-specific) |
| `freshness_watermark` | ETL watermark when applicable |
| `status` / `error` | `running` → `success` \| `failed` |

The **Pipeline health** panel on `/insights` reads recent runs + per-job 24h counts (SQL also in Under the Hood). Migration: `db/migrations/006_pipeline_runs.sql`. Contract soft-rejects from `/api/analytics/events` show as `contract_rejects_24h` (see [`contracts.md`](contracts.md)).

## Scale benchmarks

`npm run bench:views -- --write-docs` seeds **5M** (or `--count=10000000`) synthetic `view_events` into a throwaway DB, times naive vs rollup queries, captures EXPLAIN before/after, and writes numbers into [`benchmarks.md`](benchmarks.md). Datasets stay under gitignored `benchmarks/out/` / `/tmp`.

## Never commit

`.env.local`, `data/`, `*.db`, `uploads/`, `warehouse/out/`, `warehouse/*.duckdb`, `pipeline/.venv/`, `pipeline/.dagster_home/`, `dbt/target/`, `dbt/logs/`, `dbt/dbt_packages/`, `benchmarks/out/`.
