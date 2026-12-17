-- 007_analytics_contracts.sql
-- Versioned analytics event contract + dead-letter for rejected payloads.
-- Applied once by lib/migrate.ts. Fresh installs use db/schema.sql and stamp this id.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS analytics_event_dead_letters (
  id               INTEGER PRIMARY KEY,
  schema_version   INTEGER,
  reason           TEXT    NOT NULL
                           CHECK (length(reason) BETWEEN 1 AND 256),
  event_json       TEXT
                           CHECK (event_json IS NULL OR length(event_json) <= 8000),
  batch_id         TEXT
                           CHECK (batch_id IS NULL OR (
                             length(batch_id) BETWEEN 8 AND 64
                             AND batch_id NOT GLOB '*[^a-zA-Z0-9_-]*'
                           )),
  created_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_analytics_dead_letters_created
  ON analytics_event_dead_letters(created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_analytics_dead_letters_reason
  ON analytics_event_dead_letters(reason, created_at DESC);
