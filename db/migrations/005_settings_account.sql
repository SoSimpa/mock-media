-- 005_settings_account.sql — token_version, password reset, outbox, user_settings
PRAGMA foreign_keys = ON;

-- Session invalidation: JWTs carry tv; bumping this column invalidates older tokens.
ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0
  CHECK (token_version >= 0);

-- Single-use password reset tokens (store SHA-256 of the secret only).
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

CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user
  ON password_reset_tokens(user_id, created_at DESC);

-- Fake email outbox (no real SMTP). Visible at /dev/outbox in non-production / DEBUG.
CREATE TABLE IF NOT EXISTS email_outbox (
  id           INTEGER PRIMARY KEY,
  kind         TEXT    NOT NULL CHECK (kind IN ('password_reset', 'forgot_username')),
  to_email     TEXT    NOT NULL,
  subject      TEXT    NOT NULL,
  body         TEXT    NOT NULL,
  meta_json    TEXT,
  created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_email_outbox_created ON email_outbox(created_at DESC, id DESC);

-- Per-user appearance prefs (logged-in). Logged-out uses the mm_prefs cookie only.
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
