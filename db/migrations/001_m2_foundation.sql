-- 001_m2_foundation.sql
-- Upgrade Milestone 1 schema → Milestone 2 foundation.
-- Applied once by lib/migrate.ts (tracked in schema_migrations).
-- Fresh installs use db/schema.sql instead and stamp this id without re-running.
--
-- Adds: posts/comments edited_at + media/quote columns; hashtags/mentions;
-- reposts/bookmarks; notifications; DMs; blocks/mutes/reports; FTS5 + sync triggers.
-- Keep column/table definitions aligned with db/schema.sql.

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------------
-- posts: edit marker, local media, quotes
-- ---------------------------------------------------------------------------
ALTER TABLE posts ADD COLUMN media_path TEXT
  CHECK (media_path IS NULL OR (
    length(media_path) BETWEEN 1 AND 512
    AND media_path NOT LIKE '/%'
    AND media_path NOT LIKE '%..%'
    AND instr(media_path, char(92)) = 0
    AND media_path NOT GLOB '*[^a-zA-Z0-9._/-]*'
  ));

ALTER TABLE posts ADD COLUMN media_mime TEXT
  CHECK (media_mime IS NULL OR media_mime IN (
    'image/jpeg', 'image/png', 'image/webp', 'image/gif'
  ));

ALTER TABLE posts ADD COLUMN quote_of_post_id INTEGER
  REFERENCES posts(id) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE posts ADD COLUMN edited_at TEXT;

CREATE INDEX IF NOT EXISTS idx_posts_quote_of ON posts(quote_of_post_id);

-- ---------------------------------------------------------------------------
-- comments: edit marker
-- ---------------------------------------------------------------------------
ALTER TABLE comments ADD COLUMN edited_at TEXT;

-- ---------------------------------------------------------------------------
-- hashtags + post_hashtags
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

CREATE INDEX IF NOT EXISTS idx_post_hashtags_hashtag ON post_hashtags(hashtag_id);

-- ---------------------------------------------------------------------------
-- mentions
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

CREATE INDEX IF NOT EXISTS idx_mentions_user ON mentions(mentioned_user_id);
CREATE INDEX IF NOT EXISTS idx_mentions_post ON mentions(post_id);

-- ---------------------------------------------------------------------------
-- reposts / bookmarks
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS reposts (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  post_id     INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, post_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS bookmarks (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  post_id     INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, post_id)
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS idx_reposts_post ON reposts(post_id);
CREATE INDEX IF NOT EXISTS idx_bookmarks_post ON bookmarks(post_id);
CREATE INDEX IF NOT EXISTS idx_bookmarks_user_created ON bookmarks(user_id, created_at DESC, post_id DESC);

-- ---------------------------------------------------------------------------
-- notifications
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

CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications(user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_unread ON notifications(user_id, read_at, created_at DESC);

-- ---------------------------------------------------------------------------
-- DMs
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

CREATE INDEX IF NOT EXISTS idx_messages_conversation_created ON messages(conversation_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_conversations_user_a ON conversations(user_a_id);
CREATE INDEX IF NOT EXISTS idx_conversations_user_b ON conversations(user_b_id);

CREATE TRIGGER IF NOT EXISTS trg_conversations_updated_at
AFTER UPDATE ON conversations FOR EACH ROW
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE conversations SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id;
END;

-- ---------------------------------------------------------------------------
-- blocks / mutes / reports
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

CREATE INDEX IF NOT EXISTS idx_blocks_blocked ON blocks(blocked_id);
CREATE INDEX IF NOT EXISTS idx_mutes_muted ON mutes(muted_id);
CREATE INDEX IF NOT EXISTS idx_reports_reporter ON reports(reporter_id);

-- ---------------------------------------------------------------------------
-- FTS5 + sync triggers (backfill existing rows after create)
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

-- Backfill FTS from existing content (idempotent enough for a one-shot migration).
INSERT INTO users_fts(rowid, username, display_name, bio)
  SELECT id, username, display_name, COALESCE(bio, '') FROM users;
INSERT INTO posts_fts(rowid, body)
  SELECT id, body FROM posts;
INSERT INTO hashtags_fts(rowid, tag)
  SELECT id, tag FROM hashtags;
