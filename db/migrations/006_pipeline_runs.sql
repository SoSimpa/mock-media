-- 006_pipeline_runs.sql
-- Pipeline observability: one row per CLI step or Dagster asset/check materialization.
-- Applied once by lib/migrate.ts. Fresh installs use db/schema.sql and stamp this id.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS pipeline_runs (
  id                   TEXT    NOT NULL PRIMARY KEY
                               CHECK (length(id) BETWEEN 8 AND 64)
                               CHECK (id NOT GLOB '*[^a-zA-Z0-9_-]*'),
  job_name             TEXT    NOT NULL
                               CHECK (length(job_name) BETWEEN 1 AND 64),
  asset_key            TEXT
                               CHECK (asset_key IS NULL OR length(asset_key) BETWEEN 1 AND 128),
  started_at           TEXT    NOT NULL
                               CHECK (length(started_at) BETWEEN 20 AND 40),
  ended_at             TEXT
                               CHECK (ended_at IS NULL OR length(ended_at) BETWEEN 20 AND 40),
  duration_ms          INTEGER CHECK (duration_ms IS NULL OR duration_ms >= 0),
  rows_in              INTEGER CHECK (rows_in IS NULL OR rows_in >= 0),
  rows_out             INTEGER CHECK (rows_out IS NULL OR rows_out >= 0),
  freshness_watermark  TEXT
                               CHECK (freshness_watermark IS NULL OR length(freshness_watermark) BETWEEN 10 AND 64),
  status               TEXT    NOT NULL
                               CHECK (status IN ('running', 'success', 'failed')),
  error                TEXT
                               CHECK (error IS NULL OR length(error) <= 4000),
  meta_json            TEXT,
  created_at           TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_pipeline_runs_job_started
  ON pipeline_runs(job_name, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_pipeline_runs_status_started
  ON pipeline_runs(status, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_pipeline_runs_started
  ON pipeline_runs(started_at DESC);
