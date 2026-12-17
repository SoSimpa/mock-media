-- 004_ranked_feed_hashtags.sql
-- Ranked For You + engagement columns on post_stats_lifetime + user_interest +
-- ranked feed snapshots for stable paging. Hashtag backfill runs in JS after
-- this migration (lib/hashtag-backfill.ts) because SQLite cannot parse #tags.

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------------
-- Engagement counters on lifetime rollups (likes / reposts / replies)
-- Views + dwell still come from etl:views; these are synced from junction tables.
-- ---------------------------------------------------------------------------
ALTER TABLE post_stats_lifetime ADD COLUMN likes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE post_stats_lifetime ADD COLUMN reposts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE post_stats_lifetime ADD COLUMN replies INTEGER NOT NULL DEFAULT 0;

-- ---------------------------------------------------------------------------
-- Per-user hashtag affinity (ETL / incremental from likes, reposts, comments)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_interest (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  hashtag_id  INTEGER NOT NULL REFERENCES hashtags(id) ON DELETE CASCADE ON UPDATE CASCADE,
  score       REAL    NOT NULL DEFAULT 0 CHECK (score >= 0),
  updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, hashtag_id)
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS idx_user_interest_user_score
  ON user_interest(user_id, score DESC, hashtag_id);

-- ---------------------------------------------------------------------------
-- Ranked feed snapshots — freeze ordering so load-more is stable
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ranked_feed_snapshots (
  id          INTEGER PRIMARY KEY,
  viewer_id   INTEGER REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at  TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS ranked_feed_items (
  snapshot_id INTEGER NOT NULL REFERENCES ranked_feed_snapshots(id) ON DELETE CASCADE ON UPDATE CASCADE,
  position    INTEGER NOT NULL CHECK (position >= 0),
  post_id     INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  score       REAL    NOT NULL,
  engagement  REAL    NOT NULL DEFAULT 0,
  following   REAL    NOT NULL DEFAULT 0,
  affinity    REAL    NOT NULL DEFAULT 0,
  freshness   REAL    NOT NULL DEFAULT 0,
  seen_penalty REAL   NOT NULL DEFAULT 0,
  exploration REAL    NOT NULL DEFAULT 0,
  reasons_json TEXT   NOT NULL DEFAULT '[]',
  PRIMARY KEY (snapshot_id, position)
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS idx_ranked_feed_items_post
  ON ranked_feed_items(post_id);

CREATE INDEX IF NOT EXISTS idx_ranked_feed_snapshots_viewer
  ON ranked_feed_snapshots(viewer_id, created_at DESC);

-- Seed engagement counters from live junction tables (idempotent upsert).
INSERT INTO post_stats_lifetime (post_id, views, unique_viewers, total_dwell_ms, avg_dwell_ms, likes, reposts, replies, updated_at)
SELECT
  p.id,
  COALESCE(s.views, 0),
  COALESCE(s.unique_viewers, 0),
  COALESCE(s.total_dwell_ms, 0),
  COALESCE(s.avg_dwell_ms, 0),
  (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id),
  (SELECT COUNT(*) FROM reposts r WHERE r.post_id = p.id),
  (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id),
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM posts p
LEFT JOIN post_stats_lifetime s ON s.post_id = p.id
ON CONFLICT(post_id) DO UPDATE SET
  likes = excluded.likes,
  reposts = excluded.reposts,
  replies = excluded.replies,
  updated_at = excluded.updated_at;
