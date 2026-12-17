# Analytics warehouse (star schema)

Mock Media keeps **OLTP** in SQLite (`data/app.db`) for the live app, and exports an **OLAP** star schema for teaching analytics queries.

```bash
npm run warehouse:build                 # incremental (watermark)
npm run warehouse:build -- --full-rebuild
```

**Outputs (gitignored — never commit):**

| Path | What |
|---|---|
| `warehouse/mock_media.duckdb` | DuckDB database with dims + facts |
| `warehouse/out/*.parquet` | One Parquet file per table |
| `warehouse/_meta.json` | Row counts, watermark, reconciliation |

Readable SQL models: `warehouse/models/00_schema.sql`.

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

- **Surrogate keys** (`*_sk`) are stable integers for joins; natural keys (`user_id`, `event_id`, `source_pk`) enable SQLite reconciliation and idempotent loads.
- **Watermark** on `view_events.ingested_at` + `event_id` for incremental `fact_post_views`. Dims and engagement use upsert-by-natural-key (small local tables).
- **Idempotent re-runs:** same SQLite snapshot → same fact counts (`ON CONFLICT DO NOTHING` / upsert).
- **Reconciliation:** build prints duck vs SQLite counts for users, posts, view_events; exits non-zero on drift.

## Engine / fallback

This environment uses the **`duckdb` Node native addon** successfully. If native bindings fail on another machine:

1. Prefer upgrading Node / rebuilding `duckdb`.
2. Documented fallback: export the same tables as Parquet via a pure-JS writer (e.g. Arrow/Parquet WASM) using the same in-memory star rows — keep `warehouse/models/00_schema.sql` as the contract. The build script prints a pointer to this doc on failure.

## Example OLAP query (DuckDB CLI)

```sql
SELECT d.date_id, COUNT(*) AS views, AVG(f.dwell_ms) AS avg_dwell
FROM fact_post_views f
JOIN dim_date d ON d.date_sk = f.date_sk
GROUP BY 1
ORDER BY 1;
```
