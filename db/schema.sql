-- db/schema.sql — Mock Media relational schema (SQLite 3.37+)
-- Owner: Database Manager.
--
-- Apply with:  npm run db:reset   (or: sqlite3 data/app.db < db/schema.sql)
--
-- IMPORTANT: SQLite enforces foreign keys only when "PRAGMA foreign_keys = ON"
-- is set on EACH connection (it is OFF by default, and the setting is not
-- stored in the file). lib/db.ts sets it on every connection it opens.
-- The pragma below covers CLI usage of this file.
--
-- Design notes
-- * Primary keys: INTEGER PRIMARY KEY (rowid alias). Compact, fast, and
--   auto-assigned; fine for a single-node SQLite app. Posts/comments/users are
--   visible in URLs, so ids are enumerable — acceptable for a mock app.
-- * Timestamps: TEXT in ISO-8601 UTC ("YYYY-MM-DDTHH:MM:SS.sssZ"), which sorts
--   correctly as text and maps directly to JS Date / JSON.
-- * Normalization: 3NF. Counts (likes, comments, followers) are NOT stored as
--   columns; they are derived with COUNT(*) so they can never drift.
-- * likes and follows are junction tables for many-to-many relationships;
--   their composite primary key doubles as the "no duplicates" constraint.
-- * Usernames and emails are stored lowercase (enforced by CHECK) with UNIQUE,
--   which gives case-insensitive uniqueness without a separate index.
-- * Passwords: only bcrypt hashes are stored (password_hash), never plaintext.
--   A bcrypt hash is 60 chars: $2b$<cost>$<22-char salt><31-char hash>.
-- * Milestone 2 additions: edited_at, media paths, quotes, hashtags/mentions,
--   reposts/bookmarks, notifications, DMs, blocks/mutes/reports, FTS5 search.
-- * Milestone 2.5: append-only view_events + post_stats_* rollups + etl_watermarks
--   (raw → ETL → aggregated; authors see aggregates only — never who-viewed).
-- * Keyset paging convention (feeds, notifications, DMs, search): order by
--   (created_at DESC, id DESC) and page with (created_at, id) < (?, ?).

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------------
-- schema_migrations (applied by lib/migrate.ts; stamped on fresh installs)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS schema_migrations (
  id          TEXT    NOT NULL PRIMARY KEY,
  applied_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- ---------------------------------------------------------------------------
-- Analytics event dead-letter (contract rejects)
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- users
-- Profile fields: display_name, bio, avatar_url (http(s) or site-relative).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY,
  username      TEXT    NOT NULL UNIQUE
                        CHECK (length(username) BETWEEN 3 AND 30)
                        CHECK (username = lower(username))
                        CHECK (username NOT GLOB '*[^a-z0-9_]*'),
  email         TEXT    NOT NULL UNIQUE
                        CHECK (length(email) BETWEEN 3 AND 254)
                        CHECK (email = lower(email))
                        CHECK (email LIKE '%_@_%.__%')
                        -- only safe characters (no spaces, <, >, quotes) and exactly one '@'
                        CHECK (email NOT GLOB '*[^a-z0-9._%+@-]*')
                        CHECK (email NOT LIKE '%@%@%')
                        CHECK (email NOT LIKE '%..%'),
  password_hash TEXT    NOT NULL
                        CHECK (length(password_hash) = 60)
                        CHECK (password_hash GLOB '$2[aby]$[0-9][0-9]$*'),
  display_name  TEXT    NOT NULL
                        CHECK (length(trim(display_name)) BETWEEN 1 AND 50),
  bio           TEXT    CHECK (bio IS NULL OR length(bio) <= 280),
  avatar_url    TEXT    CHECK (avatar_url IS NULL OR (
                          length(avatar_url) <= 2048
                          -- allow-list: http(s):// or a site-relative path (not protocol-relative //)
                          AND (avatar_url LIKE 'https://_%' OR avatar_url LIKE 'http://_%'
                               OR (avatar_url LIKE '/_%' AND avatar_url NOT LIKE '//%'))
                          AND avatar_url NOT GLOB '*[^ -~]*'
                          AND instr(avatar_url, ' ') = 0
                          -- no backslash (browsers normalize "\\" to "/"): char(92)
                          AND instr(avatar_url, char(92)) = 0
                        )),
  -- Bumped on password change/reset so older JWTs (claim tv) stop verifying.
  token_version INTEGER NOT NULL DEFAULT 0 CHECK (token_version >= 0),
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- ---------------------------------------------------------------------------
-- posts
-- edited_at: NULL until the author edits the body.
-- media_path: relative path under uploads/ (local disk only; no remote fetch).
-- quote_of_post_id: optional quote-tweet of another post.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS posts (
  id                INTEGER PRIMARY KEY,
  author_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  body              TEXT    NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 280),
  media_path        TEXT    CHECK (media_path IS NULL OR (
                          length(media_path) BETWEEN 1 AND 512
                          AND media_path NOT LIKE '/%'
                          AND media_path NOT LIKE '%..%'
                          AND instr(media_path, char(92)) = 0
                          AND media_path NOT GLOB '*[^a-zA-Z0-9._/-]*'
                        )),
  media_mime        TEXT    CHECK (media_mime IS NULL OR media_mime IN (
                          'image/jpeg', 'image/png', 'image/webp', 'image/gif',
                          'video/mp4', 'video/webm'
                        )),
  quote_of_post_id  INTEGER REFERENCES posts(id) ON DELETE SET NULL ON UPDATE CASCADE,
  edited_at         TEXT,
  created_at        TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at        TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (media_path IS NULL OR media_mime IS NOT NULL),
  CHECK (media_mime IS NULL OR media_path IS NOT NULL)
);

-- ---------------------------------------------------------------------------
-- comments (optional parent_comment_id => threaded replies)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS comments (
  id                INTEGER PRIMARY KEY,
  post_id           INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  author_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  parent_comment_id INTEGER,
  body              TEXT    NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 280),
  edited_at         TEXT,
  created_at        TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at        TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (parent_comment_id IS NULL OR parent_comment_id <> id),
  -- A reply's parent must be a comment on the SAME post (composite FK).
  FOREIGN KEY (parent_comment_id, post_id) REFERENCES comments(id, post_id)
    ON DELETE CASCADE ON UPDATE CASCADE
);
-- Target for the composite FK above (id alone is already unique).
CREATE UNIQUE INDEX IF NOT EXISTS uq_comments_id_post ON comments(id, post_id);

-- ---------------------------------------------------------------------------
-- likes (user <-> post, many-to-many). PK prevents double-likes.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS likes (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  post_id     INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, post_id)
) WITHOUT ROWID;

-- ---------------------------------------------------------------------------
-- follows (follower -> followee, directed many-to-many). PK prevents duplicates.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS follows (
  follower_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  followee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (follower_id, followee_id),
  CHECK (follower_id <> followee_id)
) WITHOUT ROWID;

-- ---------------------------------------------------------------------------
-- hashtags + post_hashtags (extracted from post bodies; trending / search)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hashtags (
  id          INTEGER PRIMARY KEY,
  tag         TEXT    NOT NULL UNIQUE
                      CHECK (length(tag) BETWEEN 1 AND 50)
                      CHECK (tag = lower(tag))
                      CHECK (tag NOT GLOB '*[^a-z0-9_]*'),
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS post_hashtags (
  post_id     INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  hashtag_id  INTEGER NOT NULL REFERENCES hashtags(id) ON DELETE CASCADE ON UPDATE CASCADE,
  PRIMARY KEY (post_id, hashtag_id)
) WITHOUT ROWID;

-- ---------------------------------------------------------------------------
-- mentions (@user in a post or comment body)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS mentions (
  id                 INTEGER PRIMARY KEY,
  mentioned_user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  post_id            INTEGER REFERENCES posts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  comment_id         INTEGER REFERENCES comments(id) ON DELETE CASCADE ON UPDATE CASCADE,
  created_at         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (
    (post_id IS NOT NULL AND comment_id IS NULL)
    OR (post_id IS NULL AND comment_id IS NOT NULL)
  )
);

-- ---------------------------------------------------------------------------
-- reposts (simple reshare; quotes live on posts.quote_of_post_id)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS reposts (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  post_id     INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, post_id)
) WITHOUT ROWID;

-- ---------------------------------------------------------------------------
-- bookmarks (saved posts)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS bookmarks (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  post_id     INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, post_id)
) WITHOUT ROWID;

-- ---------------------------------------------------------------------------
-- notifications (recipient = user_id; actor performed the action)
-- Keyset page on (created_at, id).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS notifications (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  actor_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  type        TEXT    NOT NULL CHECK (type IN (
                    'like', 'follow', 'comment', 'mention', 'repost', 'quote', 'message'
                  )),
  post_id     INTEGER REFERENCES posts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  comment_id  INTEGER REFERENCES comments(id) ON DELETE CASCADE ON UPDATE CASCADE,
  read_at     TEXT,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (user_id <> actor_id)
);

-- ---------------------------------------------------------------------------
-- DMs: one conversation per unordered pair; messages keyset on (created_at, id)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS conversations (
  id          INTEGER PRIMARY KEY,
  user_a_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  user_b_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (user_a_id < user_b_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_conversations_pair ON conversations(user_a_id, user_b_id);

CREATE TABLE IF NOT EXISTS messages (
  id               INTEGER PRIMARY KEY,
  conversation_id  INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE ON UPDATE CASCADE,
  sender_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  body             TEXT    NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 2000),
  read_at          TEXT,
  created_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- ---------------------------------------------------------------------------
-- blocks / mutes / reports (moderation)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS blocks (
  blocker_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  blocked_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS mutes (
  muter_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  muted_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (muter_id, muted_id),
  CHECK (muter_id <> muted_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS reports (
  id                 INTEGER PRIMARY KEY,
  reporter_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  reported_user_id   INTEGER REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  post_id            INTEGER REFERENCES posts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  comment_id         INTEGER REFERENCES comments(id) ON DELETE CASCADE ON UPDATE CASCADE,
  reason             TEXT    NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  created_at         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (
    reported_user_id IS NOT NULL
    OR post_id IS NOT NULL
    OR comment_id IS NOT NULL
  )
);

-- ---------------------------------------------------------------------------
-- View analytics (M2.5): raw events + daily/lifetime rollups + ETL watermark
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

CREATE TABLE IF NOT EXISTS post_stats_lifetime (
  post_id          INTEGER NOT NULL PRIMARY KEY
                           REFERENCES posts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  views            INTEGER NOT NULL DEFAULT 0 CHECK (views >= 0),
  unique_viewers   INTEGER NOT NULL DEFAULT 0 CHECK (unique_viewers >= 0),
  total_dwell_ms   INTEGER NOT NULL DEFAULT 0 CHECK (total_dwell_ms >= 0),
  avg_dwell_ms     REAL    NOT NULL DEFAULT 0 CHECK (avg_dwell_ms >= 0),
  p50_dwell_ms     INTEGER CHECK (p50_dwell_ms IS NULL OR p50_dwell_ms >= 0),
  p90_dwell_ms     INTEGER CHECK (p90_dwell_ms IS NULL OR p90_dwell_ms >= 0),
  -- Engagement counters for ranked For You (synced from likes/reposts/comments)
  likes            INTEGER NOT NULL DEFAULT 0 CHECK (likes >= 0),
  reposts          INTEGER NOT NULL DEFAULT 0 CHECK (reposts >= 0),
  replies          INTEGER NOT NULL DEFAULT 0 CHECK (replies >= 0),
  updated_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Per-user hashtag affinity (ETL / incremental from likes, reposts, comments on tagged posts)
CREATE TABLE IF NOT EXISTS user_interest (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  hashtag_id  INTEGER NOT NULL REFERENCES hashtags(id) ON DELETE CASCADE ON UPDATE CASCADE,
  score       REAL    NOT NULL DEFAULT 0 CHECK (score >= 0),
  updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, hashtag_id)
) WITHOUT ROWID;

-- Ranked For You snapshots — freeze ordering so load-more is stable
CREATE TABLE IF NOT EXISTS ranked_feed_snapshots (
  id          INTEGER PRIMARY KEY,
  viewer_id   INTEGER REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at  TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS ranked_feed_items (
  snapshot_id  INTEGER NOT NULL REFERENCES ranked_feed_snapshots(id) ON DELETE CASCADE ON UPDATE CASCADE,
  position     INTEGER NOT NULL CHECK (position >= 0),
  post_id      INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  score        REAL    NOT NULL,
  engagement   REAL    NOT NULL DEFAULT 0,
  following    REAL    NOT NULL DEFAULT 0,
  affinity     REAL    NOT NULL DEFAULT 0,
  freshness    REAL    NOT NULL DEFAULT 0,
  seen_penalty REAL    NOT NULL DEFAULT 0,
  exploration  REAL    NOT NULL DEFAULT 0,
  reasons_json TEXT    NOT NULL DEFAULT '[]',
  PRIMARY KEY (snapshot_id, position)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS etl_watermarks (
  pipeline             TEXT NOT NULL PRIMARY KEY
                            CHECK (length(pipeline) BETWEEN 1 AND 64),
  watermark_at         TEXT NOT NULL,
  watermark_event_id   TEXT,
  updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- ---------------------------------------------------------------------------
-- Pipeline observability (CLI steps + Dagster assets)
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- Account recovery + appearance (settings)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id           INTEGER PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  token_hash   TEXT    NOT NULL UNIQUE
                       CHECK (length(token_hash) = 64)
                       CHECK (token_hash NOT GLOB '*[^a-f0-9]*'),
  expires_at   TEXT    NOT NULL,
  used_at      TEXT,
  created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS email_outbox (
  id           INTEGER PRIMARY KEY,
  kind         TEXT    NOT NULL CHECK (kind IN ('password_reset', 'forgot_username')),
  to_email     TEXT    NOT NULL,
  subject      TEXT    NOT NULL,
  body         TEXT    NOT NULL,
  meta_json    TEXT,
  created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS user_settings (
  user_id         INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  theme           TEXT    NOT NULL DEFAULT 'system'
                          CHECK (theme IN ('light', 'dark', 'system')),
  text_size       TEXT    NOT NULL DEFAULT 'default'
                          CHECK (text_size IN ('s', 'default', 'l', 'xl')),
  reduced_motion  INTEGER NOT NULL DEFAULT 0 CHECK (reduced_motion IN (0, 1)),
  high_contrast   INTEGER NOT NULL DEFAULT 0 CHECK (high_contrast IN (0, 1)),
  density         TEXT    NOT NULL DEFAULT 'comfortable'
                          CHECK (density IN ('comfortable', 'compact')),
  updated_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- ---------------------------------------------------------------------------
-- media (normalized post attachments: images + video; multi-item via position)
-- Legacy posts.media_path / media_mime remain as the primary/first attachment.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS media (
  id           INTEGER PRIMARY KEY,
  post_id      INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  kind         TEXT    NOT NULL CHECK (kind IN ('image', 'video')),
  path         TEXT    NOT NULL
                       CHECK (length(path) BETWEEN 1 AND 512)
                       CHECK (path NOT LIKE '/%')
                       CHECK (path NOT LIKE '%..%')
                       CHECK (instr(path, char(92)) = 0)
                       CHECK (path NOT GLOB '*[^a-zA-Z0-9._/-]*'),
  mime         TEXT    NOT NULL CHECK (mime IN (
                         'image/jpeg', 'image/png', 'image/webp', 'image/gif',
                         'video/mp4', 'video/webm'
                       )),
  position     INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0 AND position < 20),
  bytes        INTEGER CHECK (bytes IS NULL OR bytes >= 0),
  duration_ms  INTEGER CHECK (duration_ms IS NULL OR (duration_ms >= 0 AND duration_ms <= 180000)),
  poster_path  TEXT    CHECK (poster_path IS NULL OR (
                         length(poster_path) BETWEEN 1 AND 512
                         AND poster_path NOT LIKE '/%'
                         AND poster_path NOT LIKE '%..%'
                         AND instr(poster_path, char(92)) = 0
                         AND poster_path NOT GLOB '*[^a-zA-Z0-9._/-]*'
                       )),
  created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (kind <> 'video' OR mime IN ('video/mp4', 'video/webm')),
  CHECK (kind <> 'image' OR mime IN ('image/jpeg', 'image/png', 'image/webp', 'image/gif')),
  CHECK (kind <> 'image' OR duration_ms IS NULL)
);

-- ---------------------------------------------------------------------------
-- Indexes for real query patterns
-- ---------------------------------------------------------------------------
-- Profile page: a user's posts, newest first.
CREATE INDEX IF NOT EXISTS idx_posts_author_created   ON posts(author_id, created_at DESC, id DESC);
-- Global/home feed ordering by time, and keyset paging: (created_at, id) < (?, ?).
CREATE INDEX IF NOT EXISTS idx_posts_created          ON posts(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_posts_quote_of         ON posts(quote_of_post_id);
-- Post detail: a post's comments in chronological order; FK index on post_id.
CREATE INDEX IF NOT EXISTS idx_comments_post_created  ON comments(post_id, created_at, id);
-- FK index: comments by author.
CREATE INDEX IF NOT EXISTS idx_comments_author        ON comments(author_id);
-- FK index: replies to a comment (and ON DELETE CASCADE lookups).
CREATE INDEX IF NOT EXISTS idx_comments_parent        ON comments(parent_comment_id);
-- FK index: "who liked this post" / like counts (PK covers lookups by user_id).
CREATE INDEX IF NOT EXISTS idx_likes_post             ON likes(post_id);
-- FK index: "who follows X" / follower counts (PK covers "who does X follow").
CREATE INDEX IF NOT EXISTS idx_follows_followee       ON follows(followee_id);
-- Hashtags / mentions
CREATE INDEX IF NOT EXISTS idx_post_hashtags_hashtag  ON post_hashtags(hashtag_id);
CREATE INDEX IF NOT EXISTS idx_mentions_user          ON mentions(mentioned_user_id);
CREATE INDEX IF NOT EXISTS idx_mentions_post          ON mentions(post_id);
-- Reposts / bookmarks
CREATE INDEX IF NOT EXISTS idx_reposts_post           ON reposts(post_id);
CREATE INDEX IF NOT EXISTS idx_bookmarks_post         ON bookmarks(post_id);
CREATE INDEX IF NOT EXISTS idx_bookmarks_user_created ON bookmarks(user_id, created_at DESC, post_id DESC);
-- Notifications keyset: unread first is an app concern; index supports recipient paging.
CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications(user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_unread  ON notifications(user_id, read_at, created_at DESC);
-- DMs
CREATE INDEX IF NOT EXISTS idx_messages_conversation_created ON messages(conversation_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_conversations_user_a   ON conversations(user_a_id);
CREATE INDEX IF NOT EXISTS idx_conversations_user_b   ON conversations(user_b_id);
-- Moderation
CREATE INDEX IF NOT EXISTS idx_blocks_blocked         ON blocks(blocked_id);
CREATE INDEX IF NOT EXISTS idx_mutes_muted            ON mutes(muted_id);
CREATE INDEX IF NOT EXISTS idx_reports_reporter       ON reports(reporter_id);
-- View analytics (ETL watermark seeks + post/day aggregates)
CREATE INDEX IF NOT EXISTS idx_view_events_post_ingested ON view_events(post_id, ingested_at);
CREATE INDEX IF NOT EXISTS idx_view_events_ingested      ON view_events(ingested_at, event_id);
CREATE INDEX IF NOT EXISTS idx_view_events_session       ON view_events(session_id);
CREATE INDEX IF NOT EXISTS idx_view_events_post_day      ON view_events(post_id, started_at);
CREATE INDEX IF NOT EXISTS idx_post_stats_daily_day      ON post_stats_daily(day);
CREATE INDEX IF NOT EXISTS idx_media_post_position       ON media(post_id, position, id);
CREATE INDEX IF NOT EXISTS idx_user_interest_user_score  ON user_interest(user_id, score DESC, hashtag_id);
CREATE INDEX IF NOT EXISTS idx_ranked_feed_items_post    ON ranked_feed_items(post_id);
CREATE INDEX IF NOT EXISTS idx_ranked_feed_snapshots_viewer ON ranked_feed_snapshots(viewer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user ON password_reset_tokens(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_outbox_created      ON email_outbox(created_at DESC, id DESC);

-- ---------------------------------------------------------------------------
-- FTS5 full-text search (users, posts, hashtags)
-- content= keeps the external table as source of truth; triggers sync changes.
-- ---------------------------------------------------------------------------
CREATE VIRTUAL TABLE IF NOT EXISTS users_fts USING fts5(
  username,
  display_name,
  bio,
  content='users',
  content_rowid='id'
);

CREATE VIRTUAL TABLE IF NOT EXISTS posts_fts USING fts5(
  body,
  content='posts',
  content_rowid='id'
);

CREATE VIRTUAL TABLE IF NOT EXISTS hashtags_fts USING fts5(
  tag,
  content='hashtags',
  content_rowid='id'
);

-- users FTS sync
CREATE TRIGGER IF NOT EXISTS trg_users_fts_ai AFTER INSERT ON users BEGIN
  INSERT INTO users_fts(rowid, username, display_name, bio)
  VALUES (NEW.id, NEW.username, NEW.display_name, COALESCE(NEW.bio, ''));
END;
CREATE TRIGGER IF NOT EXISTS trg_users_fts_ad AFTER DELETE ON users BEGIN
  INSERT INTO users_fts(users_fts, rowid, username, display_name, bio)
  VALUES ('delete', OLD.id, OLD.username, OLD.display_name, COALESCE(OLD.bio, ''));
END;
CREATE TRIGGER IF NOT EXISTS trg_users_fts_au AFTER UPDATE OF username, display_name, bio ON users BEGIN
  INSERT INTO users_fts(users_fts, rowid, username, display_name, bio)
  VALUES ('delete', OLD.id, OLD.username, OLD.display_name, COALESCE(OLD.bio, ''));
  INSERT INTO users_fts(rowid, username, display_name, bio)
  VALUES (NEW.id, NEW.username, NEW.display_name, COALESCE(NEW.bio, ''));
END;

-- posts FTS sync
CREATE TRIGGER IF NOT EXISTS trg_posts_fts_ai AFTER INSERT ON posts BEGIN
  INSERT INTO posts_fts(rowid, body) VALUES (NEW.id, NEW.body);
END;
CREATE TRIGGER IF NOT EXISTS trg_posts_fts_ad AFTER DELETE ON posts BEGIN
  INSERT INTO posts_fts(posts_fts, rowid, body) VALUES ('delete', OLD.id, OLD.body);
END;
CREATE TRIGGER IF NOT EXISTS trg_posts_fts_au AFTER UPDATE OF body ON posts BEGIN
  INSERT INTO posts_fts(posts_fts, rowid, body) VALUES ('delete', OLD.id, OLD.body);
  INSERT INTO posts_fts(rowid, body) VALUES (NEW.id, NEW.body);
END;

-- hashtags FTS sync
CREATE TRIGGER IF NOT EXISTS trg_hashtags_fts_ai AFTER INSERT ON hashtags BEGIN
  INSERT INTO hashtags_fts(rowid, tag) VALUES (NEW.id, NEW.tag);
END;
CREATE TRIGGER IF NOT EXISTS trg_hashtags_fts_ad AFTER DELETE ON hashtags BEGIN
  INSERT INTO hashtags_fts(hashtags_fts, rowid, tag) VALUES ('delete', OLD.id, OLD.tag);
END;
CREATE TRIGGER IF NOT EXISTS trg_hashtags_fts_au AFTER UPDATE OF tag ON hashtags BEGIN
  INSERT INTO hashtags_fts(hashtags_fts, rowid, tag) VALUES ('delete', OLD.id, OLD.tag);
  INSERT INTO hashtags_fts(rowid, tag) VALUES (NEW.id, NEW.tag);
END;

-- ---------------------------------------------------------------------------
-- updated_at triggers (SQLite has no ON UPDATE column clause)
-- ---------------------------------------------------------------------------
CREATE TRIGGER IF NOT EXISTS trg_users_updated_at
AFTER UPDATE ON users FOR EACH ROW
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE users SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_posts_updated_at
AFTER UPDATE ON posts FOR EACH ROW
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE posts SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_comments_updated_at
AFTER UPDATE ON comments FOR EACH ROW
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE comments SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_conversations_updated_at
AFTER UPDATE ON conversations FOR EACH ROW
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE conversations SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id;
END;

-- A comment's parent is fixed at insert time. Inserts cannot create cycles
-- (a parent must already exist), so blocking re-parenting prevents cycles like A->B->A.
CREATE TRIGGER IF NOT EXISTS trg_comments_parent_immutable
BEFORE UPDATE OF parent_comment_id ON comments
FOR EACH ROW
WHEN NEW.parent_comment_id IS NOT OLD.parent_comment_id
BEGIN
  SELECT RAISE(ABORT, 'parent_comment_id cannot be changed after insert');
END;
