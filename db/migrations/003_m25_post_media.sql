-- 003_m25_post_media.sql — normalized post media (images + video) with position.
PRAGMA foreign_keys = ON;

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

CREATE INDEX IF NOT EXISTS idx_media_post_position ON media(post_id, position, id);

-- Backfill from legacy posts.media_path / media_mime (images only historically).
INSERT INTO media (post_id, kind, path, mime, position, created_at)
SELECT p.id,
       'image',
       p.media_path,
       p.media_mime,
       0,
       p.created_at
FROM posts p
WHERE p.media_path IS NOT NULL
  AND p.media_mime IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM media m WHERE m.post_id = p.id AND m.path = p.media_path);
