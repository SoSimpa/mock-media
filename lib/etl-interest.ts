/**
 * Rebuild user_interest from engagement on tagged posts.
 * Sources: likes, reposts, comments (weighted). Safe to re-run (DELETE + INSERT).
 */
import type Database from "better-sqlite3";

type DB = Database.Database;

export interface InterestEtlResult {
  users: number;
  rows: number;
}

const WEIGHT_LIKE = 1.0;
const WEIGHT_REPOST = 1.5;
const WEIGHT_COMMENT = 1.2;

/**
 * Recompute affinity scores for one user or all users.
 * score(user, hashtag) = w_like*likes + w_repost*reposts + w_comment*comments
 * on posts carrying that hashtag (excluding the user's own posts).
 */
export function rebuildUserInterests(db: DB, userId?: number): InterestEtlResult {
  const clear = userId
    ? db.prepare("DELETE FROM user_interest WHERE user_id = ?")
    : db.prepare("DELETE FROM user_interest");
  const insert = db.prepare(
    [
      "INSERT INTO user_interest (user_id, hashtag_id, score, updated_at)",
      "VALUES (@user_id, @hashtag_id, @score, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
    ].join(" "),
  );

  const sql = [
    "SELECT e.user_id, ph.hashtag_id,",
    "  SUM(e.w) AS score",
    "FROM (",
    "  SELECT l.user_id AS user_id, l.post_id AS post_id, @w_like AS w FROM likes l",
    "  UNION ALL",
    "  SELECT r.user_id, r.post_id, @w_repost FROM reposts r",
    "  UNION ALL",
    "  SELECT c.author_id, c.post_id, @w_comment FROM comments c",
    ") e",
    "JOIN posts p ON p.id = e.post_id AND p.author_id <> e.user_id",
    "JOIN post_hashtags ph ON ph.post_id = e.post_id",
    userId != null ? "WHERE e.user_id = @user_id" : "",
    "GROUP BY e.user_id, ph.hashtag_id",
    "HAVING SUM(e.w) > 0",
  ]
    .filter(Boolean)
    .join("\n");

  const params = {
    w_like: WEIGHT_LIKE,
    w_repost: WEIGHT_REPOST,
    w_comment: WEIGHT_COMMENT,
    user_id: userId ?? null,
  };

  let rows = 0;
  const users = new Set<number>();

  const tx = db.transaction(() => {
    if (userId != null) clear.run(userId);
    else clear.run();

    const scored = db.prepare(sql).all(params) as {
      user_id: number;
      hashtag_id: number;
      score: number;
    }[];
    for (const r of scored) {
      insert.run({
        user_id: r.user_id,
        hashtag_id: r.hashtag_id,
        score: r.score,
      });
      users.add(r.user_id);
      rows += 1;
    }
  });
  tx();

  return { users: users.size, rows };
}

/** Sync likes/reposts/replies on post_stats_lifetime for one post or all posts. */
export function syncEngagementStats(db: DB, postId?: number): number {
  const sql = [
    "INSERT INTO post_stats_lifetime (post_id, views, unique_viewers, total_dwell_ms, avg_dwell_ms, likes, reposts, replies, updated_at)",
    "SELECT",
    "  p.id,",
    "  COALESCE(s.views, 0),",
    "  COALESCE(s.unique_viewers, 0),",
    "  COALESCE(s.total_dwell_ms, 0),",
    "  COALESCE(s.avg_dwell_ms, 0),",
    "  (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id),",
    "  (SELECT COUNT(*) FROM reposts r WHERE r.post_id = p.id),",
    "  (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id),",
    "  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
    "FROM posts p",
    "LEFT JOIN post_stats_lifetime s ON s.post_id = p.id",
    postId != null ? "WHERE p.id = @post_id" : "",
    "ON CONFLICT(post_id) DO UPDATE SET",
    "  likes = excluded.likes,",
    "  reposts = excluded.reposts,",
    "  replies = excluded.replies,",
    "  updated_at = excluded.updated_at",
  ]
    .filter(Boolean)
    .join("\n");

  const info = db.prepare(sql).run(postId != null ? { post_id: postId } : {});
  return info.changes;
}
