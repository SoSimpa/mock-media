# Analytics warehouse (star schema)

Mock Media keeps **OLTP** in SQLite (`data/app.db`) for the live app, and builds an **OLAP** star schema with **dbt-duckdb** for teaching analytics queries.

```bash
npm run warehouse:build                              # incremental dbt build + Parquet
npm run warehouse:build -- --partition-date=2026-12-01  # rebuild one day (delete+insert)
npm run warehouse:build -- --full-rebuild            # only path that passes dbt --full-refresh
```

**Preferred path (PR A):** Python `mm-warehouse` → `dbt build` (staging → dims → facts) → Parquet under `warehouse/out/`.

**Deprecated:** the Node DuckDB builder (`lib/warehouse/build.ts`, `npm run warehouse:build:ts`) remains for comparison/parity but is no longer the documented default. Prefer dbt models under `dbt/`.

**Outputs (gitignored — never commit):**

| Path | What |
|---|---|
| `warehouse/mock_media.duckdb` | DuckDB database with dims + facts |
| `warehouse/out/*.parquet` | One Parquet file per table |
| `warehouse/_meta.json` | Row counts, reconciliation |

Readable contract (legacy Node schema): `warehouse/models/00_schema.sql`.  
dbt models: `dbt/models/` (staging + marts). Lineage: [`docs/img/dbt-lineage.png`](img/dbt-lineage.png).

## ER (star)

```mermaid
erDiagram
  dim_date ||--o{ fact_post_views : date_sk
  dim_date ||--o{ fact_engagement : date_sk
  dim_date ||--o{ fact_posts : date_sk
  dim_user ||--o{ fact_post_views : user_sk
  dim_user ||--o{ fact_engagement : actor_user_sk
  dim_user ||--o{ fact_posts : author_user_sk
  dim_post ||--o{ fact_post_views : post_sk
  dim_post ||--o{ fact_engagement : post_sk
  dim_post ||--|| fact_posts : post_sk
  dim_surface ||--o{ fact_post_views : surface_sk

  dim_user {
    int user_sk PK
    int user_id UK
    string username
    date signup_date
  }
  dim_post {
    int post_sk PK
    int post_id UK
    int author_user_sk FK
  }
  dim_date {
    int date_sk PK
    date date_id UK
  }
  dim_surface {
    int surface_sk PK
    string surface_code UK
  }
  fact_post_views {
    bigint view_sk PK
    string event_id UK
    int post_sk FK
    int user_sk FK
    int date_sk FK
    int surface_sk FK
    int dwell_ms
  }
  fact_engagement {
    bigint engagement_sk PK
    string event_type
    int actor_user_sk FK
    int post_sk FK
    string source_pk UK
  }
  fact_posts {
    int post_sk PK
    int like_count
    int view_count
  }
```

## Design notes

- **Surrogate keys** (`*_sk`) join facts to dims; natural keys (`user_id`, `event_id`, `source_pk`) reconcile to SQLite.
- **Incremental** `fact_post_views` / `fact_engagement` use DuckDB-compatible `delete+insert` on natural keys (`event_id` / `source_table+source_pk`). Optional `partition_date` (YYYY-MM-DD) rebuilds only that day; otherwise a watermark on `ingested_at` / `created_at` applies. **`--full-refresh` only** via `mm-warehouse --full-rebuild` or Dagster op config `full_refresh: true` on `mock_media_dbt_assets`. Dims and `fact_posts` remain full tables (small local demo).
- **Tests:** unique / not_null / relationships / accepted_values + singular reconciliation tests vs OLTP counts; source freshness on `view_events`.
- **Exposures:** `/analytics` and `/insights` declared in `dbt/models/marts/exposures.yml`.
- **Docs:** `cd dbt && dbt docs generate` (after a warehouse build).

## Notebook

`notebooks/parquet_analysis.ipynb` reads `warehouse/out/*.parquet` with pandas (outputs cleared in git).

## Engine / fallback

Requires Python (`pipeline/` via uv) and DuckDB. If native bindings fail:

1. Prefer upgrading Python / reinstalling `duckdb` / `dbt-duckdb`.
2. Legacy Node path: `npm run warehouse:build:ts` (deprecated).
