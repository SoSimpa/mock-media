-- DEPRECATED as the primary build path: prefer dbt/models (npm run warehouse:build).
-- Kept as the readable star-schema contract / legacy Node builder reference.
-- Star schema for Mock Media analytics warehouse (DuckDB).
-- Surrogate keys: *_sk INTEGER. Natural keys retained for reconciliation to SQLite.

CREATE TABLE IF NOT EXISTS etl_watermarks (
  pipeline VARCHAR PRIMARY KEY,
  watermark_at TIMESTAMP,
  watermark_id VARCHAR,
  updated_at TIMESTAMP
);

CREATE TABLE IF NOT EXISTS dim_date (
  date_sk INTEGER PRIMARY KEY,          -- YYYYMMDD
  date_id DATE NOT NULL UNIQUE,
  year INTEGER NOT NULL,
  month INTEGER NOT NULL,
  day INTEGER NOT NULL,
  week_of_year INTEGER NOT NULL,
  day_of_week INTEGER NOT NULL,         -- ISO: 1=Mon .. 7=Sun
  is_weekend BOOLEAN NOT NULL
);

CREATE TABLE IF NOT EXISTS dim_user (
  user_sk INTEGER PRIMARY KEY,          -- surrogate (= users.id for this demo)
  user_id INTEGER NOT NULL UNIQUE,      -- SQLite natural key
  username VARCHAR NOT NULL,
  display_name VARCHAR NOT NULL,
  created_at TIMESTAMP NOT NULL,
  signup_date DATE NOT NULL
);

CREATE TABLE IF NOT EXISTS dim_post (
  post_sk INTEGER PRIMARY KEY,          -- surrogate (= posts.id)
  post_id INTEGER NOT NULL UNIQUE,
  author_user_sk INTEGER NOT NULL,
  body_preview VARCHAR,
  created_at TIMESTAMP NOT NULL,
  created_date DATE NOT NULL,
  has_media BOOLEAN NOT NULL
);

CREATE TABLE IF NOT EXISTS dim_surface (
  surface_sk INTEGER PRIMARY KEY,
  surface_code VARCHAR NOT NULL UNIQUE  -- feed | profile | post
);

CREATE TABLE IF NOT EXISTS fact_post_views (
  view_sk BIGINT PRIMARY KEY,           -- hash/row surrogate
  event_id VARCHAR NOT NULL UNIQUE,     -- SQLite natural key (idempotent)
  post_sk INTEGER NOT NULL,
  user_sk INTEGER,                      -- null = anonymous
  date_sk INTEGER NOT NULL,
  surface_sk INTEGER NOT NULL,
  session_id VARCHAR NOT NULL,
  dwell_ms INTEGER NOT NULL,
  started_at TIMESTAMP NOT NULL,
  ingested_at TIMESTAMP NOT NULL
);

CREATE TABLE IF NOT EXISTS fact_engagement (
  engagement_sk BIGINT PRIMARY KEY,
  event_type VARCHAR NOT NULL,          -- like | comment | repost | follow | bookmark
  actor_user_sk INTEGER NOT NULL,
  post_sk INTEGER,
  target_user_sk INTEGER,
  date_sk INTEGER NOT NULL,
  created_at TIMESTAMP NOT NULL,
  source_table VARCHAR NOT NULL,
  source_pk VARCHAR NOT NULL            -- idempotent natural key
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_fact_engagement_source
  ON fact_engagement(source_table, source_pk);

CREATE TABLE IF NOT EXISTS fact_posts (
  post_sk INTEGER PRIMARY KEY,
  author_user_sk INTEGER NOT NULL,
  date_sk INTEGER NOT NULL,
  created_at TIMESTAMP NOT NULL,
  like_count INTEGER NOT NULL,
  comment_count INTEGER NOT NULL,
  repost_count INTEGER NOT NULL,
  bookmark_count INTEGER NOT NULL,
  view_count INTEGER NOT NULL
);
