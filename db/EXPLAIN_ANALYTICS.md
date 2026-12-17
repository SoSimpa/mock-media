# EXPLAIN QUERY PLAN — view analytics

Educational notes for the main analytics queries. Run against a seeded DB after
`npm run seed:views` + `npm run etl:views` (throwaway copy — never commit `data/`).

For **5–10M** scale timings + before/after EXPLAIN captured by the harness, see
[`docs/benchmarks.md`](../docs/benchmarks.md) (`npm run bench:views -- --write-docs`).

```bash
sqlite3 data/app.db
PRAGMA foreign_keys = ON;
```

## Ingest path

```sql
EXPLAIN QUERY PLAN
INSERT OR IGNORE INTO view_events
  (event_id, post_id, viewer_id, session_id, surface, started_at, dwell_ms)
VALUES ('e_demo_1', 1, 2, 'sess_demo', 'post', '2026-12-10T12:00:00.000Z', 2500);
```

Primary key lookup on `event_id` makes idempotent retries O(log n).

## ETL watermark seek

```sql
EXPLAIN QUERY PLAN
SELECT event_id, post_id, viewer_id, session_id, started_at, dwell_ms, ingested_at
FROM view_events
WHERE ingested_at > '2026-12-01T00:00:00.000Z'
   OR (ingested_at = '2026-12-01T00:00:00.000Z' AND event_id > '')
ORDER BY ingested_at ASC, event_id ASC;
```

Expect `USING INDEX idx_view_events_ingested` (covering `(ingested_at, event_id)`).

## Lifetime rollup serve (author panel + public view_count)

```sql
EXPLAIN QUERY PLAN
SELECT post_id, views, unique_viewers, total_dwell_ms, avg_dwell_ms,
       p50_dwell_ms, p90_dwell_ms, updated_at
FROM post_stats_lifetime WHERE post_id = 1;
```

Expect `SEARCH post_stats_lifetime USING INTEGER PRIMARY KEY` (or table PK).

## Author top-by-views

```sql
EXPLAIN QUERY PLAN
SELECT p.id AS post_id, p.body, p.created_at,
  COALESCE(s.views, 0) AS views,
  COALESCE(s.unique_viewers, 0) AS unique_viewers,
  COALESCE(s.avg_dwell_ms, 0) AS avg_dwell_ms,
  COALESCE(s.total_dwell_ms, 0) AS total_dwell_ms
FROM posts p
LEFT JOIN post_stats_lifetime s ON s.post_id = p.id
WHERE p.author_id = 1
ORDER BY views DESC, p.created_at DESC, p.id DESC
LIMIT 10;
```

Expect `idx_posts_author_created` (or author filter) plus PK probe into `post_stats_lifetime`.

## Daily history

```sql
EXPLAIN QUERY PLAN
SELECT post_id, day, views, unique_viewers, total_dwell_ms, avg_dwell_ms,
       p50_dwell_ms, p90_dwell_ms, updated_at
FROM post_stats_daily
WHERE post_id = 1
ORDER BY day DESC
LIMIT 30;
```

Composite PK `(post_id, day)` supports the equality + day order.
