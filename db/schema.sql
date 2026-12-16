-- db/schema.sql — Mock Media relational schema (SQLite 3.37+)
-- Owner: Database Manager.
--
-- Apply with:  sqlite3 db/app.db < db/schema.sql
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

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------------
-- users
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
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- ---------------------------------------------------------------------------
-- posts
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS posts (
  id            INTEGER PRIMARY KEY,
  author_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  body          TEXT    NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 280),
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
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
-- Indexes for real query patterns
-- ---------------------------------------------------------------------------
-- Profile page: a user's posts, newest first.
CREATE INDEX IF NOT EXISTS idx_posts_author_created   ON posts(author_id, created_at DESC, id DESC);
-- Global/home feed ordering by time, and keyset paging: (created_at, id) < (?, ?).
CREATE INDEX IF NOT EXISTS idx_posts_created          ON posts(created_at DESC, id DESC);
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

-- A comment's parent is fixed at insert time. Inserts cannot create cycles
-- (a parent must already exist), so blocking re-parenting prevents cycles like A->B->A.
CREATE TRIGGER IF NOT EXISTS trg_comments_parent_immutable
BEFORE UPDATE OF parent_comment_id ON comments
FOR EACH ROW
WHEN NEW.parent_comment_id IS NOT OLD.parent_comment_id
BEGIN
  SELECT RAISE(ABORT, 'parent_comment_id cannot be changed after insert');
END;
