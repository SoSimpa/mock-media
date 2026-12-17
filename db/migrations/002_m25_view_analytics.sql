-- 002_m25_view_analytics.sql
-- Milestone 2.5: append-only view_events + rollup tables + ETL watermark.
-- Applied once by lib/migrate.ts. Fresh installs use db/schema.sql and stamp this id.

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------------
-- Raw events (append-only). event_id is client-generated for idempotent dedupe.
-- viewer_id is nullable (anonymous) and never exposed as a "who viewed" list.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS view_events (
  event_id     TEXT    NOT NULL PRIMARY KEY
                       CHECK (length(event_id) BETWEEN 8 AND 64)
                       CHECK (event_id NOT GLOB '*[^a-zA-Z0-9_-]*'),
  post_id      INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  viewer_id    INTEGER REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE,
  session_id   TEXT    NOT NULL
                       CHECK (length(session_id) BETWEEN 8 AND 64)
                       CHECK (session_id NOT GLOB '*[^a-zA-Z0-9_-]*'),
  surface      TEXT    NOT NULL CHECK (surface IN ('feed', 'profile', 'post')),
  started_at   TEXT    NOT NULL
                       CHECK (length(started_at) BETWEEN 20 AND 40),
  dwell_ms     INTEGER NOT NULL
                       CHECK (dwell_ms >= 0 AND dwell_ms <= 300000),
  ingested_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_view_events_post_ingested
  ON view_events(post_id, ingested_at);
CREATE INDEX IF NOT EXISTS idx_view_events_ingested
  ON view_events(ingested_at, event_id);
CREATE INDEX IF NOT EXISTS idx_view_events_session
  ON view_events(session_id);
CREATE INDEX IF NOT EXISTS idx_view_events_post_day
  ON view_events(post_id, started_at);

-- ---------------------------------------------------------------------------
-- Daily rollups (one row per post per UTC calendar day)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS post_stats_daily (
  post_id          INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  day              TEXT    NOT NULL
                           CHECK (length(day) = 10)
                           CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  views            INTEGER NOT NULL DEFAULT 0 CHECK (views >= 0),
  unique_viewers   INTEGER NOT NULL DEFAULT 0 CHECK (unique_viewers >= 0),
  total_dwell_ms   INTEGER NOT NULL DEFAULT 0 CHECK (total_dwell_ms >= 0),
  avg_dwell_ms     REAL    NOT NULL DEFAULT 0 CHECK (avg_dwell_ms >= 0),
  p50_dwell_ms     INTEGER CHECK (p50_dwell_ms IS NULL OR p50_dwell_ms >= 0),
  p90_dwell_ms     INTEGER CHECK (p90_dwell_ms IS NULL OR p90_dwell_ms >= 0),
  updated_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (post_id, day)
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS idx_post_stats_daily_day ON post_stats_daily(day);

-- ---------------------------------------------------------------------------
-- Lifetime rollups (one row per post) — cheap public view_count source
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS post_stats_lifetime (
  post_id          INTEGER NOT NULL PRIMARY KEY
                           REFERENCES posts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  views            INTEGER NOT NULL DEFAULT 0 CHECK (views >= 0),
  unique_viewers   INTEGER NOT NULL DEFAULT 0 CHECK (unique_viewers >= 0),
  total_dwell_ms   INTEGER NOT NULL DEFAULT 0 CHECK (total_dwell_ms >= 0),
  avg_dwell_ms     REAL    NOT NULL DEFAULT 0 CHECK (avg_dwell_ms >= 0),
  p50_dwell_ms     INTEGER CHECK (p50_dwell_ms IS NULL OR p50_dwell_ms >= 0),
  p90_dwell_ms     INTEGER CHECK (p90_dwell_ms IS NULL OR p90_dwell_ms >= 0),
  updated_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- ---------------------------------------------------------------------------
-- ETL watermark (pipeline = 'views')
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS etl_watermarks (
  pipeline             TEXT NOT NULL PRIMARY KEY
                            CHECK (length(pipeline) BETWEEN 1 AND 64),
  watermark_at         TEXT NOT NULL,
  watermark_event_id   TEXT,
  updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
