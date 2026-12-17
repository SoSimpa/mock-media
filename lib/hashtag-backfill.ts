/**
 * Backfill hashtags + post_hashtags from post bodies that already contain #tags.
 * Runs after migration 004 (and on demand). Safe to re-run (ON CONFLICT DO NOTHING).
 */
import type Database from "better-sqlite3";
import { parseHashtags } from "./hashtags";

type DB = Database.Database;

export function backfillHashtagsFromPosts(db: DB): {
  posts_scanned: number;
  links_added: number;
  tags_upserted: number;
} {
  const posts = db.prepare("SELECT id, body FROM posts").all() as { id: number; body: string }[];
  const upsert = db.prepare("INSERT INTO hashtags (tag) VALUES (?) ON CONFLICT(tag) DO NOTHING");
  const byTag = db.prepare("SELECT id FROM hashtags WHERE tag = ?");
  const link = db.prepare(
    "INSERT INTO post_hashtags (post_id, hashtag_id) VALUES (?, ?) ON CONFLICT DO NOTHING",
  );

  let links_added = 0;
  let tags_upserted = 0;

  const tx = db.transaction(() => {
    for (const p of posts) {
      for (const tag of parseHashtags(p.body)) {
        const u = upsert.run(tag);
        if (u.changes > 0) tags_upserted += 1;
        const row = byTag.get(tag) as { id: number } | undefined;
        if (!row) continue;
        const l = link.run(p.id, row.id);
        if (l.changes > 0) links_added += 1;
      }
    }
  });
  tx();

  return { posts_scanned: posts.length, links_added, tags_upserted };
}
