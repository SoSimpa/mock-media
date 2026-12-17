# View analytics scale benchmarks

Local numbers for **5–10M** synthetic `view_events` on SQLite: seed throughput, ETL rebuild, and **before/after** query plans for author-facing stats.

Never commit benchmark datasets (`benchmarks/out/`, `*.db`). Throwaway DBs live under `/tmp` by default.

## How to reproduce

```bash
# Default: 5,000,000 events → JSON on stdout; updates the numbers section below
npm run bench:views -- --write-docs

# Optional 10M (longer; needs ~disk for WAL)
npm run bench:views -- --count=10000000 --write-docs

# Keep the DB under gitignored benchmarks/out/
npm run bench:views -- --count=5000000 --keep
```

The harness (`scripts/bench-view-events.ts`):

1. Creates a fresh SQLite file (schema + seed, never `data/app.db`)
2. Bulk-inserts N synthetic `view_events`
3. Times a **naive** `COUNT(*)/AVG(dwell_ms)` on raw `view_events` for one `post_id` and captures `EXPLAIN QUERY PLAN` (**before**)
4. Runs `mm-etl-views --rebuild` against that DB
5. Times `post_stats_lifetime` PK lookup and captures `EXPLAIN QUERY PLAN` (**after**)

See also `db/EXPLAIN_ANALYTICS.md` for the teaching query set.

## Latest measured numbers

<!-- BENCH_NUMBERS_BEGIN -->
Captured **2026-12-17 3:29 AM America/Detroit** (`2026-12-17T08:29:34Z`) on `Linux 6.12.115+` / Node v22.24.0.

| Metric | Value |
|---|---|
| Events | **5,000,000** |
| DB size (after seed) | 1429.6 MB |
| Seed wall time | 258.5s (19,341 events/s) |
| ETL `--rebuild` | 60.9s |
| Lifetime rollup rows | 30 |
| Naive `COUNT/AVG` hot | **347 ms** |
| `post_stats_lifetime` PK hot | **&lt;1 ms** (timer rounded to 0) |
| Speedup | **~3470×** (vs 0.1 ms floor) |

### EXPLAIN — before (naive raw scan)

```
SEARCH view_events USING INDEX idx_view_events_post_day (post_id=?)
```

### EXPLAIN — after (lifetime rollup PK)

```
SEARCH post_stats_lifetime USING INTEGER PRIMARY KEY (rowid=?)
```
<!-- BENCH_NUMBERS_END -->

## Reading the result

| Path | What it proves |
|---|---|
| Naive raw `COUNT/AVG` | Scales with events per post — full index/table work on `view_events` |
| `post_stats_lifetime` PK | O(1) serve path authors and public `view_count` use after ETL |
| ETL `--rebuild` | One-time cost to materialize rollups; incremental runs are cheaper (watermark) |

Indexes that matter at scale: `idx_view_events_ingested`, `idx_view_events_post_ingested`, `idx_view_events_post_day`, plus PK on `post_stats_lifetime` / `(post_id, day)` on `post_stats_daily`.
