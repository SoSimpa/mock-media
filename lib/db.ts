/**
 * lib/db.ts — SQLite access via better-sqlite3 with raw, parameterized SQL.
 * Owner: Database Manager. SERVER ONLY (native module + filesystem).
 *
 * - One shared connection per process (singleton, kept on globalThis so Next.js
 *   dev hot-reload does not open a new connection on every reload).
 * - DB file: data/app.db (override with DATABASE_PATH). If the file has no
 *   tables yet, db/schema.sql and db/seed.sql are applied automatically.
 * - PRAGMA foreign_keys = ON is set on the connection: SQLite disables FK
 *   enforcement by default, per connection.
 * - Every query uses bound named parameters (@name). User input is never
 *   concatenated into SQL, which prevents SQL injection.
 * - The SQL text is exported as SQL so the Under the Hood panel can show the
 *   exact statement that produced a view.
 */
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { applyPendingMigrations, hasUsersTable, stampAllMigrations } from "./migrate";
import {
  assertSafeRelPath,
  mediaUrlForPath,
  readUpload,
  tryDeleteUpload,
  UploadError,
  isAllowedImageMime,
} from "./uploads";
import { getMediaForPost, insertMediaForPost, type MediaItem, type MediaInsertInput } from "./media";
import { parseHashtags, normalizeTag, HASHTAG_MAX_PER_POST } from "./hashtags";
import { backfillHashtagsFromPosts } from "./hashtag-backfill";
import {
  rebuildUserInterests as rebuildUserInterestsRaw,
  syncEngagementStats as syncEngagementStatsRaw,
} from "./etl-interest";
import {
  createRankedSnapshot,
  decodeRankedCursor,
  encodeRankedCursor,
  itemToWhy,
  readSnapshotPage,
  RANKED_FEATURES_SQL,
  RANKING_SCORE_SQL_DOC,
  TRENDING_FEATURES_SQL,
  type RankExplanation,
  type RankedSnapshotCursor,
} from "./ranked-feed";
import { DEFAULT_RANKING_WEIGHTS } from "./ranking-config";
export type { MediaItem } from "./media";
export type { RankExplanation } from "./ranked-feed";
export { parseHashtags, normalizeTag, HASHTAG_MAX_PER_POST } from "./hashtags";
export { scorePost, engagementScore, compareRanked } from "./ranking";
export { DEFAULT_RANKING_WEIGHTS } from "./ranking-config";
export { RANKING_SCORE_SQL_DOC, RANKED_FEATURES_SQL, TRENDING_FEATURES_SQL } from "./ranked-feed";

/** Rebuild user_interest for one user or everyone (uses the process DB singleton). */
export function rebuildUserInterests(userId?: number) {
  return rebuildUserInterestsRaw(getDb(), userId);
}

/** Sync likes/reposts/replies onto post_stats_lifetime (uses the process DB singleton). */
export function syncEngagementStats(postId?: number) {
  return syncEngagementStatsRaw(getDb(), postId);
}

// ---------------------------------------------------------------------------
// Connection
// ---------------------------------------------------------------------------

export const DB_PATH = process.env.DATABASE_PATH ?? path.join(process.cwd(), "data", "app.db");

type DB = Database.Database;

const globalForDb = globalThis as unknown as { __mockMediaDb?: DB };

/**
 * Fresh DB → schema.sql (full M2) + stamp migrations + seed.
 * Existing DB → apply any pending migrations (M1 → M2 upgrade path).
 * After schema/migrations: hashtag backfill, engagement sync, interest ETL.
 */
function ensureSchema(db: DB) {
  if (!hasUsersTable(db)) {
    db.exec(fs.readFileSync(path.join(process.cwd(), "db", "schema.sql"), "utf8"));
    stampAllMigrations(db);
    const seedPath = path.join(process.cwd(), "db", "seed.sql");
    if (fs.existsSync(seedPath)) db.exec(fs.readFileSync(seedPath, "utf8"));
    finalizeRankedFeedSchema(db);
    return;
  }
  const ran = applyPendingMigrations(db);
  if (ran.includes("004_ranked_feed_hashtags") || !hasUserInterestTable(db)) {
    finalizeRankedFeedSchema(db);
  }
}

function hasUserInterestTable(db: DB): boolean {
  const row = db
    .prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'user_interest'")
    .get() as { n: number };
  return row.n > 0;
}

function finalizeRankedFeedSchema(db: DB) {
  if (!hasUserInterestTable(db)) return;
  backfillHashtagsFromPosts(db);
  syncEngagementStatsRaw(db);
  rebuildUserInterestsRaw(db);
}

export function getDb(): DB {
  if (globalForDb.__mockMediaDb) {
    // FK enforcement is per connection and can be toggled; re-assert on every access.
    globalForDb.__mockMediaDb.pragma("foreign_keys = ON");
    return globalForDb.__mockMediaDb;
  }
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const db = new Database(DB_PATH);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  ensureSchema(db);
  // schema.sql starts with its own PRAGMA, but re-assert afterwards in case it was toggled.
  db.pragma("foreign_keys = ON");
  if (db.pragma("foreign_keys", { simple: true }) !== 1) {
    throw new Error("Could not enable PRAGMA foreign_keys on the SQLite connection");
  }
  globalForDb.__mockMediaDb = db;
  return db;
}

/** Close and forget the singleton (tests / scripts). */
export function closeDb() {
  globalForDb.__mockMediaDb?.close();
  globalForDb.__mockMediaDb = undefined;
}

// ---------------------------------------------------------------------------
// SQL text (single source of truth: used by the helpers AND shown in the UI)
// ---------------------------------------------------------------------------

const PUBLIC_USER_COLS = "u.id, u.username, u.display_name, u.bio, u.avatar_url, u.created_at";

/**
 * Hide authors the viewer blocked or who blocked the viewer. No-op when logged out.
 */
const HIDE_BLOCKED = [
  "AND (@viewer IS NULL OR p.author_id NOT IN (",
  "  SELECT blocked_id FROM blocks WHERE blocker_id = @viewer",
  "  UNION SELECT blocker_id FROM blocks WHERE blocked_id = @viewer",
  "))",
].join("\n  ");

/**
 * Feed/discovery filter: also hide authors the viewer muted.
 */
const HIDE_BLOCKED_OR_MUTED = [
  HIDE_BLOCKED,
  "AND (@viewer IS NULL OR p.author_id NOT IN (SELECT muted_id FROM mutes WHERE muter_id = @viewer))",
].join("\n  ");

/**
 * Columns that turn a posts row p into a PostView (counts + viewer flags).
 * Order is fixed for postRows() raw mapping — keep in sync with that helper.
 */
const POST_VIEW_COLS = [
  "p.id, p.body, p.created_at, p.edited_at,",
  "p.media_path, p.media_mime, p.quote_of_post_id,",
  `${PUBLIC_USER_COLS},`,
  "(SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id)        AS like_count,",
  "(SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id)     AS comment_count,",
  "EXISTS (SELECT 1 FROM likes lm WHERE lm.post_id = p.id AND lm.user_id = @viewer) AS liked_by_me,",
  "(SELECT COUNT(*) FROM reposts r WHERE r.post_id = p.id) AS repost_count,",
  "EXISTS (SELECT 1 FROM reposts rm WHERE rm.post_id = p.id AND rm.user_id = @viewer) AS reposted_by_me,",
  "EXISTS (SELECT 1 FROM bookmarks bm WHERE bm.post_id = p.id AND bm.user_id = @viewer) AS bookmarked_by_me,",
  // Cheap public view count from ETL lifetime rollup (0 until etl:views runs).
  "COALESCE((SELECT s.views FROM post_stats_lifetime s WHERE s.post_id = p.id), 0) AS view_count",
].join("\n  ");

export const SQL = {
  /** Following tab: posts by people @viewer follows, plus @viewer's own posts. Keyset paging on (@cursor_created_at, @cursor_id). */
  feed: [
    `SELECT ${POST_VIEW_COLS}`,
    "FROM posts p",
    "JOIN users u ON u.id = p.author_id",
    "WHERE (p.author_id = @viewer",
    "       OR p.author_id IN (SELECT f.followee_id FROM follows f WHERE f.follower_id = @viewer))",
    "  AND (@cursor_created_at IS NULL OR (p.created_at, p.id) < (@cursor_created_at, @cursor_id))",
    HIDE_BLOCKED_OR_MUTED,
    "ORDER BY p.created_at DESC, p.id DESC",
    "LIMIT @limit",
  ].join("\n"),

  /** For you / logged-out: latest posts from everyone. */
  globalFeed: [
    `SELECT ${POST_VIEW_COLS}`,
    "FROM posts p",
    "JOIN users u ON u.id = p.author_id",
    "WHERE (@cursor_created_at IS NULL OR (p.created_at, p.id) < (@cursor_created_at, @cursor_id))",
    HIDE_BLOCKED_OR_MUTED,
    "ORDER BY p.created_at DESC, p.id DESC",
    "LIMIT @limit",
  ].join("\n"),

  /** FTS5 user search (username / display_name / bio). */
  searchUsers: [
    `SELECT ${PUBLIC_USER_COLS},`,
    "  (SELECT COUNT(*) FROM follows f WHERE f.followee_id = u.id) AS follower_count,",
    "  EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = @viewer AND f.followee_id = u.id) AS is_following",
    "FROM users_fts fts",
    "JOIN users u ON u.id = fts.rowid",
    "WHERE users_fts MATCH @q",
    "ORDER BY rank, u.username ASC",
    "LIMIT @limit",
  ].join("\n"),

  /** FTS5 post body search. */
  searchPosts: [
    `SELECT ${POST_VIEW_COLS}`,
    "FROM posts_fts fts",
    "JOIN posts p ON p.id = fts.rowid",
    "JOIN users u ON u.id = p.author_id",
    "WHERE posts_fts MATCH @q",
    HIDE_BLOCKED_OR_MUTED,
    "ORDER BY rank, p.created_at DESC, p.id DESC",
    "LIMIT @limit",
  ].join("\n"),

  /** FTS5 hashtag search. */
  searchHashtags: [
    "SELECT h.id, h.tag, h.created_at,",
    "  (SELECT COUNT(*) FROM post_hashtags ph WHERE ph.hashtag_id = h.id) AS post_count",
    "FROM hashtags_fts fts",
    "JOIN hashtags h ON h.id = fts.rowid",
    "WHERE hashtags_fts MATCH @q",
    "ORDER BY rank, post_count DESC, h.tag ASC",
    "LIMIT @limit",
  ].join("\n"),

  /**
   * Time-windowed trending: only posts in the last @window_hours, weighted by
   * recency (last 24h ×4, 72h ×2, else ×1). post_count is still raw frequency
   * in-window for the API; ORDER BY uses the weighted score.
   */
  trendingHashtags: [
    "SELECT h.id, h.tag, h.created_at,",
    "  COUNT(ph.post_id) AS post_count,",
    "  SUM(",
    "    CASE",
    "      WHEN (julianday('now') - julianday(p.created_at)) * 24.0 <= 24 THEN 4.0",
    "      WHEN (julianday('now') - julianday(p.created_at)) * 24.0 <= 72 THEN 2.0",
    "      ELSE 1.0",
    "    END",
    "  ) AS trend_score",
    "FROM hashtags h",
    "JOIN post_hashtags ph ON ph.hashtag_id = h.id",
    "JOIN posts p ON p.id = ph.post_id",
    "WHERE julianday(p.created_at) >= julianday('now') - (@window_hours / 24.0)",
    "GROUP BY h.id",
    "ORDER BY trend_score DESC, post_count DESC, h.tag ASC",
    "LIMIT @limit",
  ].join("\n"),

  postsByHashtag: [
    `SELECT ${POST_VIEW_COLS}`,
    "FROM posts p",
    "JOIN users u ON u.id = p.author_id",
    "JOIN post_hashtags ph ON ph.post_id = p.id",
    "JOIN hashtags h ON h.id = ph.hashtag_id",
    "WHERE h.tag = @tag",
    "  AND (@cursor_created_at IS NULL OR (p.created_at, p.id) < (@cursor_created_at, @cursor_id))",
    HIDE_BLOCKED_OR_MUTED,
    "ORDER BY p.created_at DESC, p.id DESC",
    "LIMIT @limit",
  ].join("\n"),

  notifications: [
    "SELECT n.id, n.type, n.post_id, n.comment_id, n.read_at, n.created_at,",
    `  ${PUBLIC_USER_COLS}`,
    "FROM notifications n",
    "JOIN users u ON u.id = n.actor_id",
    "WHERE n.user_id = @viewer",
    "  AND (@cursor_created_at IS NULL OR (n.created_at, n.id) < (@cursor_created_at, @cursor_id))",
    "ORDER BY n.created_at DESC, n.id DESC",
    "LIMIT @limit",
  ].join("\n"),

  unreadNotificationCount:
    "SELECT COUNT(*) AS unread_count FROM notifications WHERE user_id = @viewer AND read_at IS NULL",

  markNotificationRead:
    "UPDATE notifications SET read_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE user_id = @viewer AND id = @id AND read_at IS NULL",

  markAllNotificationsRead:
    "UPDATE notifications SET read_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE user_id = @viewer AND read_at IS NULL",

  insertNotification: [
    "INSERT INTO notifications (user_id, actor_id, type, post_id, comment_id)",
    "VALUES (@user_id, @actor_id, @type, @post_id, @comment_id)",
  ].join(" "),

  upsertHashtag: "INSERT INTO hashtags (tag) VALUES (@tag) ON CONFLICT(tag) DO NOTHING",
  hashtagByTag: "SELECT id, tag, created_at FROM hashtags WHERE tag = @tag",
  linkPostHashtag: "INSERT INTO post_hashtags (post_id, hashtag_id) VALUES (@post_id, @hashtag_id) ON CONFLICT DO NOTHING",
  insertMention:
    "INSERT INTO mentions (mentioned_user_id, post_id, comment_id) VALUES (@mentioned_user_id, @post_id, @comment_id)",

  profile: [
    `SELECT ${PUBLIC_USER_COLS},`,
    "  (SELECT COUNT(*) FROM follows f WHERE f.followee_id = u.id) AS follower_count,",
    "  (SELECT COUNT(*) FROM follows f WHERE f.follower_id = u.id) AS following_count,",
    "  (SELECT COUNT(*) FROM posts p WHERE p.author_id = u.id)     AS post_count,",
    "  EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = @viewer AND f.followee_id = u.id) AS is_following,",
    "  (u.id = @viewer) AS is_me,",
    "  EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_id = @viewer AND b.blocked_id = u.id) AS is_blocked_by_me,",
    "  EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_id = u.id AND b.blocked_id = @viewer) AS has_blocked_me,",
    "  EXISTS (SELECT 1 FROM mutes m WHERE m.muter_id = @viewer AND m.muted_id = u.id) AS is_muted_by_me",
    "FROM users u",
    "WHERE u.username = @username",
  ].join("\n"),

  userPosts: [
    `SELECT ${POST_VIEW_COLS}`,
    "FROM posts p",
    "JOIN users u ON u.id = p.author_id",
    "WHERE u.username = @username",
    HIDE_BLOCKED,
    "ORDER BY p.created_at DESC, p.id DESC",
  ].join("\n"),

  postDetail: [
    `SELECT ${POST_VIEW_COLS}`,
    "FROM posts p",
    "JOIN users u ON u.id = p.author_id",
    "WHERE p.id = @post_id",
  ].join("\n"),

  /**
   * Comment thread via recursive CTE: roots first, then replies nested under parents
   * (ORDER BY path). Depth is included for the Under the Hood panel.
   */
  postComments: [
    "WITH RECURSIVE thread AS (",
    "  SELECT c.id, c.post_id, c.parent_comment_id, c.body, c.created_at, c.edited_at, c.author_id,",
    "         0 AS depth, printf('%012d', c.id) AS path",
    "  FROM comments c",
    "  WHERE c.post_id = @post_id AND c.parent_comment_id IS NULL",
    "  UNION ALL",
    "  SELECT c.id, c.post_id, c.parent_comment_id, c.body, c.created_at, c.edited_at, c.author_id,",
    "         t.depth + 1, t.path || '/' || printf('%012d', c.id)",
    "  FROM comments c",
    "  JOIN thread t ON c.parent_comment_id = t.id AND c.post_id = t.post_id",
    ")",
    "SELECT t.id, t.post_id, t.parent_comment_id, t.body, t.created_at, t.edited_at,",
    `  ${PUBLIC_USER_COLS},`,
    "  t.depth",
    "FROM thread t",
    "JOIN users u ON u.id = t.author_id",
    "ORDER BY t.path",
  ].join("\n"),

  commentById: [
    "SELECT c.id, c.post_id, c.parent_comment_id, c.body, c.created_at, c.edited_at,",
    `  ${PUBLIC_USER_COLS}`,
    "FROM comments c",
    "JOIN users u ON u.id = c.author_id",
    "WHERE c.id = @comment_id",
  ].join("\n"),

  listUsers: [
    `SELECT ${PUBLIC_USER_COLS},`,
    "  (SELECT COUNT(*) FROM follows f WHERE f.followee_id = u.id) AS follower_count,",
    "  EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = @viewer AND f.followee_id = u.id) AS is_following",
    "FROM users u",
    "WHERE (@viewer IS NULL OR u.id <> @viewer)",
    "ORDER BY follower_count DESC, u.username ASC",
  ].join("\n"),

  followers: [
    `SELECT ${PUBLIC_USER_COLS},`,
    "  (SELECT COUNT(*) FROM follows f2 WHERE f2.followee_id = u.id) AS follower_count,",
    "  EXISTS (SELECT 1 FROM follows f2 WHERE f2.follower_id = @viewer AND f2.followee_id = u.id) AS is_following",
    "FROM follows f",
    "JOIN users u ON u.id = f.follower_id",
    "WHERE f.followee_id = @user_id",
    "ORDER BY f.created_at DESC",
  ].join("\n"),

  following: [
    `SELECT ${PUBLIC_USER_COLS},`,
    "  (SELECT COUNT(*) FROM follows f2 WHERE f2.followee_id = u.id) AS follower_count,",
    "  EXISTS (SELECT 1 FROM follows f2 WHERE f2.follower_id = @viewer AND f2.followee_id = u.id) AS is_following",
    "FROM follows f",
    "JOIN users u ON u.id = f.followee_id",
    "WHERE f.follower_id = @user_id",
    "ORDER BY f.created_at DESC",
  ].join("\n"),

  likeCount: "SELECT COUNT(*) AS like_count FROM likes WHERE post_id = @post_id",
  followerCount: "SELECT COUNT(*) AS follower_count FROM follows WHERE followee_id = @user_id",

  insertPost: [
    "INSERT INTO posts (author_id, body, media_path, media_mime, quote_of_post_id)",
    "VALUES (@author_id, @body, @media_path, @media_mime, @quote_of_post_id)",
  ].join(" "),
  updatePost: [
    "UPDATE posts SET body = @body,",
    "  edited_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),",
    "  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
    "WHERE id = @post_id AND author_id = @author_id",
  ].join(" "),
  deletePost: "DELETE FROM posts WHERE id = @post_id AND author_id = @author_id",
  postAuthor: "SELECT author_id FROM posts WHERE id = @post_id",
  insertComment: "INSERT INTO comments (post_id, author_id, parent_comment_id, body) VALUES (@post_id, @author_id, @parent_comment_id, @body)",
  updateComment: [
    "UPDATE comments SET body = @body,",
    "  edited_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),",
    "  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
    "WHERE id = @comment_id AND author_id = @author_id",
  ].join(" "),
  deleteComment: "DELETE FROM comments WHERE id = @comment_id AND author_id = @author_id",
  commentAuthor: "SELECT id, post_id, author_id FROM comments WHERE id = @comment_id",
  commentPost: "SELECT post_id FROM comments WHERE id = @comment_id",
  clearPostHashtags: "DELETE FROM post_hashtags WHERE post_id = @post_id",
  clearPostMentions: "DELETE FROM mentions WHERE post_id = @post_id",
  clearCommentMentions: "DELETE FROM mentions WHERE comment_id = @comment_id",
  countRepliesOnComment: "SELECT COUNT(*) AS n FROM comments WHERE parent_comment_id = @comment_id",

  likePost: "INSERT INTO likes (user_id, post_id) VALUES (@user_id, @post_id) ON CONFLICT DO NOTHING",
  unlikePost: "DELETE FROM likes WHERE user_id = @user_id AND post_id = @post_id",
  repostPost: "INSERT INTO reposts (user_id, post_id) VALUES (@user_id, @post_id) ON CONFLICT DO NOTHING",
  unrepostPost: "DELETE FROM reposts WHERE user_id = @user_id AND post_id = @post_id",
  repostCount: "SELECT COUNT(*) AS repost_count FROM reposts WHERE post_id = @post_id",
  bookmarkPost: "INSERT INTO bookmarks (user_id, post_id) VALUES (@user_id, @post_id) ON CONFLICT DO NOTHING",
  unbookmarkPost: "DELETE FROM bookmarks WHERE user_id = @user_id AND post_id = @post_id",
  followUser: "INSERT INTO follows (follower_id, followee_id) VALUES (@follower_id, @followee_id) ON CONFLICT DO NOTHING",
  unfollowUser: "DELETE FROM follows WHERE follower_id = @follower_id AND followee_id = @followee_id",

  bookmarks: [
    `SELECT ${POST_VIEW_COLS}`,
    "FROM bookmarks b",
    "JOIN posts p ON p.id = b.post_id",
    "JOIN users u ON u.id = p.author_id",
    "WHERE b.user_id = @viewer",
    "  AND (@cursor_created_at IS NULL OR (b.created_at, b.post_id) < (@cursor_created_at, @cursor_id))",
    "ORDER BY b.created_at DESC, b.post_id DESC",
    "LIMIT @limit",
  ].join("\n"),

  bookmarkCursor: "SELECT created_at FROM bookmarks WHERE user_id = @viewer AND post_id = @post_id",

  userById: "SELECT id, username, email, display_name, bio, avatar_url, token_version, created_at, updated_at FROM users WHERE id = @id",
  userByUsername: "SELECT id, username, email, display_name, bio, avatar_url, token_version, created_at, updated_at FROM users WHERE username = @username",
  userTokenVersion: "SELECT token_version FROM users WHERE id = @id",
  /** Login lookup: includes password_hash, for the server-side bcrypt compare only. */
  loginLookup: "SELECT id, username, email, password_hash, display_name, bio, avatar_url, token_version, created_at FROM users WHERE username = @login OR email = @login",
  insertUser: "INSERT INTO users (username, email, password_hash, display_name) VALUES (@username, @email, @password_hash, @display_name)",
  updateProfile: [
    "UPDATE users SET display_name = @display_name,",
    "  bio = @bio,",
    "  avatar_url = @avatar_url,",
    "  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
    "WHERE id = @id",
  ].join(" "),
  updateUsername: [
    "UPDATE users SET username = @username,",
    "  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
    "WHERE id = @id",
  ].join(" "),
  updatePasswordAndBumpTv: [
    "UPDATE users SET password_hash = @password_hash,",
    "  token_version = token_version + 1,",
    "  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
    "WHERE id = @id",
  ].join(" "),
  userByEmail: "SELECT id, username, email, display_name, bio, avatar_url, token_version, created_at, updated_at FROM users WHERE email = @email",

  insertPasswordResetToken: [
    "INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)",
    "VALUES (@user_id, @token_hash, @expires_at)",
  ].join(" "),
  findPasswordResetToken: [
    "SELECT id, user_id, token_hash, expires_at, used_at, created_at",
    "FROM password_reset_tokens WHERE token_hash = @token_hash",
  ].join(" "),
  markPasswordResetUsed: [
    "UPDATE password_reset_tokens SET used_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
    "WHERE id = @id AND used_at IS NULL",
  ].join(" "),
  insertEmailOutbox: [
    "INSERT INTO email_outbox (kind, to_email, subject, body, meta_json)",
    "VALUES (@kind, @to_email, @subject, @body, @meta_json)",
  ].join(" "),
  listEmailOutbox: [
    "SELECT id, kind, to_email, subject, body, meta_json, created_at",
    "FROM email_outbox ORDER BY created_at DESC, id DESC LIMIT @limit",
  ].join(" "),

  getUserSettings: [
    "SELECT user_id, theme, text_size, reduced_motion, high_contrast, density, updated_at",
    "FROM user_settings WHERE user_id = @user_id",
  ].join(" "),
  upsertUserSettings: [
    "INSERT INTO user_settings (user_id, theme, text_size, reduced_motion, high_contrast, density, updated_at)",
    "VALUES (@user_id, @theme, @text_size, @reduced_motion, @high_contrast, @density,",
    "  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
    "ON CONFLICT(user_id) DO UPDATE SET",
    "  theme = excluded.theme,",
    "  text_size = excluded.text_size,",
    "  reduced_motion = excluded.reduced_motion,",
    "  high_contrast = excluded.high_contrast,",
    "  density = excluded.density,",
    "  updated_at = excluded.updated_at",
  ].join(" "),

  inspectUsersTable: "SELECT id, username, email, password_hash, display_name, token_version, created_at FROM users ORDER BY id",
  inspectOwnUserRow:
    "SELECT id, username, email, password_hash, display_name, token_version, created_at FROM users WHERE id = @id",
  countLikesOnPost: "SELECT COUNT(*) AS n FROM likes WHERE post_id = @post_id",
  countCommentsOnPost: "SELECT COUNT(*) AS n FROM comments WHERE post_id = @post_id",
  countRepostsOnPost: "SELECT COUNT(*) AS n FROM reposts WHERE post_id = @post_id",
  countBookmarksOnPost: "SELECT COUNT(*) AS n FROM bookmarks WHERE post_id = @post_id",

  // --- DMs ---
  conversations: [
    "SELECT c.id AS conversation_id, c.created_at AS conversation_created_at, c.updated_at,",
    "  u.id AS other_id, u.username, u.display_name, u.bio, u.avatar_url, u.created_at AS other_created_at,",
    "  (SELECT m.body FROM messages m WHERE m.conversation_id = c.id",
    "   ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS last_body,",
    "  (SELECT m.created_at FROM messages m WHERE m.conversation_id = c.id",
    "   ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS last_created_at,",
    "  (SELECT m.sender_id FROM messages m WHERE m.conversation_id = c.id",
    "   ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS last_sender_id,",
    "  (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id",
    "   AND m.sender_id <> @viewer AND m.read_at IS NULL) AS unread_count",
    "FROM conversations c",
    "JOIN users u ON u.id = CASE WHEN c.user_a_id = @viewer THEN c.user_b_id ELSE c.user_a_id END",
    "WHERE c.user_a_id = @viewer OR c.user_b_id = @viewer",
    "ORDER BY c.updated_at DESC, c.id DESC",
  ].join("\n"),

  conversationById: [
    "SELECT c.id, c.user_a_id, c.user_b_id, c.created_at, c.updated_at",
    "FROM conversations c",
    "WHERE c.id = @id AND (c.user_a_id = @viewer OR c.user_b_id = @viewer)",
  ].join("\n"),

  conversationByPair:
    "SELECT id, user_a_id, user_b_id, created_at, updated_at FROM conversations WHERE user_a_id = @user_a_id AND user_b_id = @user_b_id",

  insertConversation:
    "INSERT INTO conversations (user_a_id, user_b_id) VALUES (@user_a_id, @user_b_id)",

  touchConversation:
    "UPDATE conversations SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = @id",

  messages: [
    "SELECT m.id, m.conversation_id, m.sender_id, m.body, m.read_at, m.created_at,",
    "  u.id AS author_id, u.username, u.display_name, u.bio, u.avatar_url, u.created_at AS author_created_at",
    "FROM messages m",
    "JOIN users u ON u.id = m.sender_id",
    "WHERE m.conversation_id = @conversation_id",
    "  AND (@cursor_created_at IS NULL OR (m.created_at, m.id) < (@cursor_created_at, @cursor_id))",
    "ORDER BY m.created_at DESC, m.id DESC",
    "LIMIT @limit",
  ].join("\n"),

  insertMessage:
    "INSERT INTO messages (conversation_id, sender_id, body) VALUES (@conversation_id, @sender_id, @body)",

  messageById: [
    "SELECT m.id, m.conversation_id, m.sender_id, m.body, m.read_at, m.created_at,",
    "  u.id AS author_id, u.username, u.display_name, u.bio, u.avatar_url, u.created_at AS author_created_at",
    "FROM messages m",
    "JOIN users u ON u.id = m.sender_id",
    "WHERE m.id = @id",
  ].join("\n"),

  markMessagesRead: [
    "UPDATE messages SET read_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
    "WHERE conversation_id = @conversation_id AND sender_id <> @viewer AND read_at IS NULL",
  ].join(" "),

  // --- Moderation ---
  blockUser: "INSERT INTO blocks (blocker_id, blocked_id) VALUES (@blocker_id, @blocked_id) ON CONFLICT DO NOTHING",
  unblockUser: "DELETE FROM blocks WHERE blocker_id = @blocker_id AND blocked_id = @blocked_id",
  muteUser: "INSERT INTO mutes (muter_id, muted_id) VALUES (@muter_id, @muted_id) ON CONFLICT DO NOTHING",
  unmuteUser: "DELETE FROM mutes WHERE muter_id = @muter_id AND muted_id = @muted_id",
  isBlockedEitherWay: [
    "SELECT 1 AS ok FROM blocks",
    "WHERE (blocker_id = @a AND blocked_id = @b) OR (blocker_id = @b AND blocked_id = @a)",
    "LIMIT 1",
  ].join(" "),
  insertReport: [
    "INSERT INTO reports (reporter_id, reported_user_id, post_id, comment_id, reason)",
    "VALUES (@reporter_id, @reported_user_id, @post_id, @comment_id, @reason)",
  ].join(" "),
  unfollowBothWays: [
    "DELETE FROM follows WHERE",
    "(follower_id = @a AND followee_id = @b) OR (follower_id = @b AND followee_id = @a)",
  ].join(" "),
} as const;

// ---------------------------------------------------------------------------
// Types (snake_case = SQL column names; mirror lib/ui-types.ts)
// ---------------------------------------------------------------------------

export interface PublicUser {
  id: number;
  username: string;
  display_name: string;
  bio: string | null;
  avatar_url: string | null;
  created_at: string;
}

export interface UserPrivate extends PublicUser {
  email: string;
  updated_at: string;
  token_version: number;
}

export interface LoginUser extends PublicUser {
  email: string;
  password_hash: string;
  token_version: number;
}

export type AppearanceTheme = "light" | "dark" | "system";
export type AppearanceTextSize = "s" | "default" | "l" | "xl";
export type AppearanceDensity = "comfortable" | "compact";

export interface UserSettings {
  user_id: number;
  theme: AppearanceTheme;
  text_size: AppearanceTextSize;
  reduced_motion: boolean;
  high_contrast: boolean;
  density: AppearanceDensity;
  updated_at: string;
}

export interface EmailOutboxRow {
  id: number;
  kind: "password_reset" | "forgot_username";
  to_email: string;
  subject: string;
  body: string;
  meta_json: string | null;
  created_at: string;
}

export interface PostView {
  id: number;
  body: string;
  created_at: string;
  edited_at: string | null;
  media_path: string | null;
  media_mime: string | null;
  /** Derived site-relative URL when media_path is set (`/api/media/…`). */
  media_url: string | null;
  quote_of_post_id: number | null;
  /** One-level quoted post (quoted_post.quoted_post is always null). */
  quoted_post: PostView | null;
  author: PublicUser;
  like_count: number;
  comment_count: number;
  liked_by_me: boolean;
  repost_count: number;
  reposted_by_me: boolean;
  bookmarked_by_me: boolean;
  /** Public lifetime view count from ETL rollup (cheap; 0 until etl:views). */
  view_count: number;
  /** Normalized attachments (images + video). Empty when none. */
  media: MediaItem[];
  /** Present on ranked For You pages — "Why am I seeing this?" breakdown. */
  rank_explanation?: RankExplanation | null;
}

export interface CommentView {
  id: number;
  post_id: number;
  parent_comment_id: number | null;
  body: string;
  created_at: string;
  edited_at: string | null;
  author: PublicUser;
}

export interface ProfileView {
  user: PublicUser;
  follower_count: number;
  following_count: number;
  post_count: number;
  is_following: boolean;
  is_me: boolean;
  is_blocked_by_me: boolean;
  has_blocked_me: boolean;
  is_muted_by_me: boolean;
}

export interface ConversationView {
  id: number;
  created_at: string;
  updated_at: string;
  other_user: PublicUser;
  last_body: string | null;
  last_created_at: string | null;
  last_sender_id: number | null;
  unread_count: number;
}

export interface MessageView {
  id: number;
  conversation_id: number;
  sender_id: number;
  body: string;
  read_at: string | null;
  created_at: string;
  sender: PublicUser;
}

export interface ReportView {
  id: number;
  reporter_id: number;
  reported_user_id: number | null;
  post_id: number | null;
  comment_id: number | null;
  reason: string;
  created_at: string;
}

export interface SuggestedUser extends PublicUser {
  is_following: boolean;
  follower_count: number;
}

export interface HashtagView {
  id: number;
  tag: string;
  created_at: string;
  post_count: number;
}

export type NotificationType = "like" | "follow" | "comment" | "mention" | "repost" | "quote" | "message";

export interface NotificationView {
  id: number;
  type: NotificationType;
  post_id: number | null;
  comment_id: number | null;
  read_at: string | null;
  created_at: string;
  actor: PublicUser;
}

export type FeedTab = "following" | "for_you";

export interface QueryTrace {
  label: string;
  sql: string;
  params: Record<string, unknown>;
  columns: string[];
  rows: Record<string, unknown>[];
  note?: string;
}

type Viewer = number | null | undefined;

/*
 * Joined SELECTs contain two created_at columns (post/comment and author).
 * better-sqlite3 objects would collapse duplicate names, so these run in raw
 * (array) mode and are mapped by position.
 * Post column order (POST_VIEW_COLS):
 * 0 id, 1 body, 2 created_at, 3 edited_at, 4 media_path, 5 media_mime, 6 quote_of_post_id,
 * 7 u.id, 8 username, 9 display_name, 10 bio, 11 avatar_url, 12 u.created_at,
 * 13 like_count, 14 comment_count, 15 liked_by_me, 16 repost_count, 17 reposted_by_me, 18 bookmarked_by_me,
 * 19 view_count (from post_stats_lifetime)
 */
function mapPostRow(v: unknown[]): PostView {
  const media_path = (v[4] as string | null) ?? null;
  return {
    id: v[0] as number,
    body: v[1] as string,
    created_at: v[2] as string,
    edited_at: (v[3] as string | null) ?? null,
    media_path,
    media_mime: (v[5] as string | null) ?? null,
    media_url: media_path ? mediaUrlForPath(media_path) : null,
    quote_of_post_id: (v[6] as number | null) ?? null,
    quoted_post: null,
    author: {
      id: v[7] as number,
      username: v[8] as string,
      display_name: v[9] as string,
      bio: v[10] as string | null,
      avatar_url: v[11] as string | null,
      created_at: v[12] as string,
    },
    like_count: v[13] as number,
    comment_count: v[14] as number,
    liked_by_me: Boolean(v[15]),
    repost_count: v[16] as number,
    reposted_by_me: Boolean(v[17]),
    bookmarked_by_me: Boolean(v[18]),
    view_count: (v[19] as number) ?? 0,
    media: [],
  };
}

function attachMedia(posts: PostView[]) {
  const db = getDb();
  for (const p of posts) {
    const { media } = getMediaForPost(db, p.id);
    p.media = media;
    // Prefer normalized media[0] for legacy single-slot fields when present.
    const primary = media[0];
    if (primary) {
      p.media_path = primary.path;
      p.media_mime = primary.mime;
      p.media_url = primary.url;
    }
  }
}

function postRows(sql: string, params: Record<string, unknown>, attachQuotes = true) {
  const stmt = getDb().prepare(sql).raw(true);
  const columns = stmt.columns().map((c, i) => (i === 7 ? "author_id" : i === 12 ? "author_created_at" : c.name));
  const rows = stmt.all(params) as unknown[][];
  const posts: PostView[] = rows.map(mapPostRow);
  attachMedia(posts);
  if (attachQuotes) attachQuotedPosts(posts, (params.viewer as number | null | undefined) ?? null);
  const raw = rows.map((v) => Object.fromEntries(columns.map((c, i) => [c, v[i]])));
  return { posts, raw, columns };
}

/** Fill quoted_post one level deep (no nested quotes) for a page of posts. */
function attachQuotedPosts(posts: PostView[], viewerId: Viewer) {
  const ids = [
    ...new Set(posts.map((p) => p.quote_of_post_id).filter((id): id is number => id !== null)),
  ];
  if (ids.length === 0) return;
  const byId = new Map<number, PostView>();
  for (const id of ids) {
    const { posts: found } = postRows(SQL.postDetail, { post_id: id, viewer: viewerId ?? null }, false);
    if (found[0]) {
      // Strip nested quote to keep one level.
      byId.set(id, { ...found[0], quoted_post: null, quote_of_post_id: found[0].quote_of_post_id });
    }
  }
  for (const p of posts) {
    if (p.quote_of_post_id !== null) p.quoted_post = byId.get(p.quote_of_post_id) ?? null;
  }
}

/* Comment column order: 0 c.id, 1 c.post_id, 2 parent_comment_id, 3 c.body, 4 c.created_at,
 * 5 c.edited_at, 6 u.id, 7 u.username, 8 u.display_name, 9 u.bio, 10 u.avatar_url, 11 u.created_at,
 * optional 12 depth (recursive CTE thread query). */
function commentRows(sql: string, params: Record<string, unknown>) {
  const stmt = getDb().prepare(sql).raw(true);
  const columns = stmt.columns().map((c, i) => (i === 6 ? "author_id" : i === 11 ? "author_created_at" : c.name));
  const rows = stmt.all(params) as unknown[][];
  const comments: CommentView[] = rows.map((v) => ({
    id: v[0] as number,
    post_id: v[1] as number,
    parent_comment_id: v[2] as number | null,
    body: v[3] as string,
    created_at: v[4] as string,
    edited_at: (v[5] as string | null) ?? null,
    author: {
      id: v[6] as number,
      username: v[7] as string,
      display_name: v[8] as string,
      bio: v[9] as string | null,
      avatar_url: v[10] as string | null,
      created_at: v[11] as string,
    },
  }));
  const raw = rows.map((v) => Object.fromEntries(columns.map((c, i) => [c, v[i]])));
  return { comments, raw, columns };
}

function publicUser(r: Record<string, unknown>): PublicUser {
  return {
    id: r.id as number,
    username: r.username as string,
    display_name: r.display_name as string,
    bio: r.bio as string | null,
    avatar_url: r.avatar_url as string | null,
    created_at: r.created_at as string,
  };
}

function clampLimit(limit?: number) {
  if (!limit || !Number.isFinite(limit)) return 20;
  return Math.max(1, Math.min(50, Math.floor(limit)));
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export interface FeedCursor {
  created_at: string;
  id: number;
}

export type { RankedSnapshotCursor };

const CURSOR_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** Opaque cursor = base64url("<created_at>|<id>") of the last post on the previous page. */
export function encodeFeedCursor(c: FeedCursor): string {
  return Buffer.from(c.created_at + "|" + c.id, "utf8").toString("base64url");
}

/** Chronological keyset cursor only (Following, hashtags, bookmarks, …). */
export function decodeFeedCursor(cursor: string): FeedCursor | null {
  if (!/^[A-Za-z0-9_-]{1,160}$/.test(cursor)) return null;
  // Ranked For You cursors use r|<snapshot>|<position> — not valid here.
  if (decodeRankedCursor(cursor)) return null;
  const text = Buffer.from(cursor, "base64url").toString("utf8");
  const sep = text.lastIndexOf("|");
  if (sep < 0) return null;
  const created_at = text.slice(0, sep);
  const idStr = text.slice(sep + 1);
  if (!CURSOR_TS.test(created_at) || !/^[1-9]\d{0,15}$/.test(idStr)) return null;
  return { created_at, id: Number(idStr) };
}

/** Feed page cursor: chrono (Following) or ranked snapshot (For You). */
export function decodeFeedPageCursor(cursor: string): FeedCursor | RankedSnapshotCursor | null {
  return decodeRankedCursor(cursor) ?? decodeFeedCursor(cursor);
}

function isRankedCursor(c: FeedCursor | RankedSnapshotCursor): c is RankedSnapshotCursor {
  return "snapshot_id" in c && typeof (c as RankedSnapshotCursor).snapshot_id === "number";
}

/**
 * Home feed with tabs:
 * - following: posts by followees ∪ own (empty when logged out); chrono keyset
 * - for_you: ranked discovery (engagement + affinity + time decay); snapshot paging
 */
export function getFeed(
  viewerId: Viewer,
  opts: { limit?: number; cursor?: FeedCursor | RankedSnapshotCursor | null; tab?: FeedTab } = {},
): { posts: PostView[]; next_cursor: string | null; tab: FeedTab; trace: QueryTrace[] } {
  const viewer = viewerId ?? null;
  const limit = clampLimit(opts.limit);
  const tab: FeedTab =
    opts.tab === "following" || opts.tab === "for_you"
      ? opts.tab
      : viewer !== null
        ? "following"
        : "for_you";

  if (tab === "for_you") {
    return getRankedForYouFeed(viewer, { limit, cursor: opts.cursor ?? null });
  }

  const useFollowing = tab === "following" && viewer !== null;
  const sql = useFollowing ? SQL.feed : SQL.globalFeed;
  const chrono = opts.cursor && !isRankedCursor(opts.cursor) ? opts.cursor : null;
  const params = {
    viewer,
    limit: limit + 1,
    cursor_created_at: chrono?.created_at ?? null,
    cursor_id: chrono?.id ?? null,
  };

  if (tab === "following" && viewer === null) {
    return {
      posts: [],
      next_cursor: null,
      tab,
      trace: [
        {
          label: "Following feed (logged out)",
          sql: SQL.feed,
          params,
          columns: [],
          rows: [],
          note: "Following requires a session. Log in to see posts from people you follow plus your own.",
        },
      ],
    };
  }

  const { posts, raw, columns } = postRows(sql, params);
  const hasMore = posts.length > limit;
  const page = posts.slice(0, limit);
  const last = page[page.length - 1];
  return {
    posts: page,
    next_cursor: hasMore && last ? encodeFeedCursor({ created_at: last.created_at, id: last.id }) : null,
    tab,
    trace: [
      {
        label: "Following feed",
        sql,
        params,
        columns,
        rows: raw.slice(0, limit),
        note:
          "Following = posts by followees ∪ own posts via the follows table. " +
          "Keyset cursor on (created_at, id): WHERE (created_at, id) < (:cursor_created_at, :cursor_id).",
      },
    ],
  };
}

function getRankedForYouFeed(
  viewer: number | null,
  opts: { limit: number; cursor: FeedCursor | RankedSnapshotCursor | null },
): { posts: PostView[]; next_cursor: string | null; tab: FeedTab; trace: QueryTrace[] } {
  const db = getDb();
  const limit = opts.limit;
  let snapshotId: number;
  let afterPosition = -1;
  let buildMeta: ReturnType<typeof createRankedSnapshot> | null = null;

  if (opts.cursor && isRankedCursor(opts.cursor)) {
    snapshotId = opts.cursor.snapshot_id;
    afterPosition = opts.cursor.position;
  } else {
    // Ignore stale chrono cursors on For You — start a fresh ranked snapshot.
    buildMeta = createRankedSnapshot(db, viewer, DEFAULT_RANKING_WEIGHTS);
    snapshotId = buildMeta.snapshot_id;
    afterPosition = -1;
  }

  let page = readSnapshotPage(db, snapshotId, afterPosition, limit + 1);
  if (!page || page.expired) {
    buildMeta = createRankedSnapshot(db, viewer, DEFAULT_RANKING_WEIGHTS);
    snapshotId = buildMeta.snapshot_id;
    afterPosition = -1;
    page = readSnapshotPage(db, snapshotId, afterPosition, limit + 1);
  }
  if (!page) {
    return {
      posts: [],
      next_cursor: null,
      tab: "for_you",
      trace: [
        {
          label: "For you (ranked) — empty",
          sql: RANKING_SCORE_SQL_DOC,
          params: {},
          columns: [],
          rows: [],
          note: "No candidates after filters.",
        },
      ],
    };
  }

  const hasMore = page.items.length > limit;
  const items = page.items.slice(0, limit);
  const whyByPost = new Map(items.map((it) => [it.post_id, itemToWhy(it)]));
  const posts: PostView[] = [];
  const rawRows: Record<string, unknown>[] = [];

  for (const it of items) {
    const { posts: found, raw } = postRows(SQL.postDetail, { post_id: it.post_id, viewer });
    const post = found[0];
    if (!post) continue;
    post.rank_explanation = whyByPost.get(it.post_id) ?? null;
    posts.push(post);
    rawRows.push({
      ...(raw[0] ?? {}),
      rank_score: it.score,
      rank_position: it.position,
      rank_engagement: it.engagement,
      rank_following: it.following,
      rank_affinity: it.affinity,
      rank_freshness: it.freshness,
    });
  }

  const last = items[items.length - 1];
  const next_cursor =
    hasMore && last
      ? encodeRankedCursor({ snapshot_id: snapshotId, position: last.position })
      : null;

  const featureSql = buildMeta?.sql ?? (viewer == null ? TRENDING_FEATURES_SQL : RANKED_FEATURES_SQL);
  const featureParams = buildMeta?.params ?? {
    viewer,
    candidate_limit: DEFAULT_RANKING_WEIGHTS.candidateLimit,
    cold_hours: DEFAULT_RANKING_WEIGHTS.coldStartWindowHours,
  };

  const traces: QueryTrace[] = [
    {
      label: "For you — feature SQL" + (buildMeta?.cold_start ? " (cold start → trending)" : ""),
      sql: featureSql,
      params: featureParams,
      columns: rawRows[0] ? Object.keys(rawRows[0]) : [],
      rows: rawRows,
      note:
        "Candidates exclude own / blocked / muted. Features join post_stats_lifetime + user_interest + follows + view_events. " +
        (buildMeta?.cold_start
          ? "Cold start (no follows/interests): trending window only."
          : "Personalized affinity via user_interest."),
    },
    {
      label: "For you — ranking score (weights)",
      sql: RANKING_SCORE_SQL_DOC,
      params: {
        ...DEFAULT_RANKING_WEIGHTS,
        snapshot_id: snapshotId,
      },
      columns: ["score", "engagement", "following", "affinity", "freshness", "seen_penalty", "exploration"],
      rows: items.map((it) => ({
        position: it.position,
        post_id: it.post_id,
        score: it.score,
        engagement: it.engagement,
        following: it.following,
        affinity: it.affinity,
        freshness: it.freshness,
        seen_penalty: it.seen_penalty,
        exploration: it.exploration,
      })),
      note:
        "Scores applied in TypeScript with DEFAULT_RANKING_WEIGHTS (same formula as unit tests). " +
        "Snapshot " +
        snapshotId +
        " freezes order for stable load-more (cursor = r|snapshot|position).",
    },
  ];

  return { posts, next_cursor, tab: "for_you", trace: traces };
}

export function getProfile(username: string, viewerId: Viewer): { profile: ProfileView | null; trace: QueryTrace } {
  const params = { username: username.toLowerCase(), viewer: viewerId ?? null };
  const r = getDb().prepare(SQL.profile).get(params) as Record<string, unknown> | undefined;
  const profile: ProfileView | null = r
    ? {
        user: publicUser(r),
        follower_count: r.follower_count as number,
        following_count: r.following_count as number,
        post_count: r.post_count as number,
        is_following: Boolean(r.is_following),
        is_me: Boolean(r.is_me),
        is_blocked_by_me: Boolean(r.is_blocked_by_me),
        has_blocked_me: Boolean(r.has_blocked_me),
        is_muted_by_me: Boolean(r.is_muted_by_me),
      }
    : null;
  return {
    profile,
    trace: { label: "Profile with counts", sql: SQL.profile, params, columns: r ? Object.keys(r) : [], rows: r ? [r] : [] },
  };
}

export function getUserPosts(username: string, viewerId: Viewer): { posts: PostView[]; trace: QueryTrace } {
  const params = { username: username.toLowerCase(), viewer: viewerId ?? null };
  const { posts, raw, columns } = postRows(SQL.userPosts, params);
  return { posts, trace: { label: "User posts", sql: SQL.userPosts, params, columns, rows: raw } };
}

export function getPost(postId: number, viewerId: Viewer): { post: PostView | null; trace: QueryTrace } {
  const params = { post_id: postId, viewer: viewerId ?? null };
  const { posts, raw, columns } = postRows(SQL.postDetail, params);
  return { post: posts[0] ?? null, trace: { label: "Post detail", sql: SQL.postDetail, params, columns, rows: raw } };
}

export function getComments(postId: number): { comments: CommentView[]; trace: QueryTrace } {
  const params = { post_id: postId };
  const { comments, raw, columns } = commentRows(SQL.postComments, params);
  return {
    comments,
    trace: {
      label: "Comment thread (recursive CTE)",
      sql: SQL.postComments,
      params,
      columns,
      rows: raw,
      note:
        "Parents are listed first; each reply follows its parent via the path key. depth is 0 for top-level comments.",
    },
  };
}

export function listUsers(viewerId: Viewer): { users: SuggestedUser[]; trace: QueryTrace } {
  const params = { viewer: viewerId ?? null };
  const rows = getDb().prepare(SQL.listUsers).all(params) as Record<string, unknown>[];
  return {
    users: rows.map((r) => ({ ...publicUser(r), follower_count: r.follower_count as number, is_following: Boolean(r.is_following) })),
    trace: { label: "Suggested users", sql: SQL.listUsers, params, columns: rows[0] ? Object.keys(rows[0]) : [], rows },
  };
}

function followList(
  sql: string,
  label: string,
  username: string,
  viewerId: Viewer,
): { users: SuggestedUser[]; trace: QueryTrace } | null {
  const target = getUserByUsername(username);
  if (!target) return null;
  const params = { user_id: target.id, viewer: viewerId ?? null };
  const rows = getDb().prepare(sql).all(params) as Record<string, unknown>[];
  const users = rows.map((r) => ({
    ...publicUser(r),
    follower_count: r.follower_count as number,
    is_following: Boolean(r.is_following),
  }));
  return {
    users,
    trace: {
      label,
      sql,
      params,
      columns: rows[0] ? Object.keys(rows[0]) : [],
      rows,
      note: "Join follows → users; is_following is relative to the viewer.",
    },
  };
}

export const getFollowers = (username: string, viewerId: Viewer) =>
  followList(SQL.followers, "Followers of @" + username.toLowerCase(), username, viewerId);
export const getFollowing = (username: string, viewerId: Viewer) =>
  followList(SQL.following, "Following for @" + username.toLowerCase(), username, viewerId);

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

export class DbError extends Error {
  code: "NOT_FOUND" | "VALIDATION_ERROR" | "FORBIDDEN" | "CONFLICT";
  field?: string;
  constructor(code: DbError["code"], message: string, field?: string) {
    super(message);
    this.code = code;
    this.field = field;
  }
}

function checkBody(body: unknown): string {
  if (typeof body !== "string") throw new DbError("VALIDATION_ERROR", "Body must be text", "body");
  const b = body.trim();
  if (b.length < 1 || b.length > 280) throw new DbError("VALIDATION_ERROR", "Body must be 1-280 characters", "body");
  return b;
}

/**
 * Run a write and translate raw SQLite constraint errors into DbError, so routes
 * return 404/400 instead of 500 (e.g. the referenced post/user was deleted
 * between the existence check and the insert).
 */
function mapConstraintErrors<T>(fn: () => T, fkMessage: string): T {
  try {
    return fn();
  } catch (err) {
    const code = (err as { code?: string }).code ?? "";
    if (code === "SQLITE_CONSTRAINT_FOREIGNKEY") throw new DbError("NOT_FOUND", fkMessage);
    if (code.startsWith("SQLITE_CONSTRAINT_CHECK")) throw new DbError("VALIDATION_ERROR", "Invalid data");
    if (code.startsWith("SQLITE_CONSTRAINT")) throw new DbError("CONFLICT", "Conflicting data");
    throw err;
  }
}

export function postExists(postId: number): boolean {
  return Boolean(getDb().prepare(SQL.postAuthor).get({ post_id: postId }));
}

export interface CreatePostInput {
  body: string;
  media_path?: string | null;
  media_mime?: string | null;
  quote_of_post_id?: number | null;
  /** Extra/normalized attachments (multi-image or video). position order preserved. */
  media?: MediaInsertInput[] | null;
}

/** Ensure media_path is owned by this user, exists on disk, and mime matches bytes. */
function validateOwnedMedia(authorId: number, media_path: string, media_mime: string) {
  let safe: string;
  try {
    safe = assertSafeRelPath(media_path);
  } catch (err) {
    if (err instanceof UploadError) throw new DbError("VALIDATION_ERROR", err.message, "media_path");
    throw err;
  }
  const prefix = "posts/" + authorId + "/";
  if (!safe.startsWith(prefix)) {
    throw new DbError("VALIDATION_ERROR", "media_path must be an upload owned by you", "media_path");
  }
  const allowed = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif",
    "video/mp4",
    "video/webm",
  ];
  if (!allowed.includes(media_mime)) {
    throw new DbError("VALIDATION_ERROR", "Invalid media_mime", "media_mime");
  }
  const file = readUpload(safe);
  if (!file) throw new DbError("VALIDATION_ERROR", "Uploaded media file not found", "media_path");
  if (file.mime !== media_mime) {
    throw new DbError("VALIDATION_ERROR", "media_mime does not match stored file", "media_mime");
  }
  return safe;
}

function normalizeMediaItem(
  authorId: number,
  m: MediaInsertInput,
  fallbackPosition: number,
): MediaInsertInput {
  let safe: string;
  try {
    safe = assertSafeRelPath(m.path);
  } catch (err) {
    if (err instanceof UploadError) throw new DbError("VALIDATION_ERROR", err.message, "media");
    throw err;
  }
  const prefix = "posts/" + authorId + "/";
  if (!safe.startsWith(prefix)) {
    throw new DbError("VALIDATION_ERROR", "media path must be an upload owned by you", "media");
  }
  const kind = m.kind === "video" || m.mime.startsWith("video/") ? "video" : "image";
  const file = readUpload(safe);
  if (!file) throw new DbError("VALIDATION_ERROR", "Uploaded media file not found", "media");
  if (file.mime !== m.mime) {
    throw new DbError("VALIDATION_ERROR", "media mime does not match stored file", "media");
  }
  if (kind === "image" && !isAllowedImageMime(m.mime)) {
    throw new DbError("VALIDATION_ERROR", "Invalid image mime", "media");
  }
  if (kind === "video" && m.mime !== "video/mp4" && m.mime !== "video/webm") {
    throw new DbError("VALIDATION_ERROR", "Invalid video mime", "media");
  }
  let poster: string | null = m.poster_path ?? null;
  if (poster) {
    let posterSafe: string;
    try {
      posterSafe = assertSafeRelPath(poster);
    } catch (err) {
      if (err instanceof UploadError) throw new DbError("VALIDATION_ERROR", err.message, "media");
      throw err;
    }
    if (!posterSafe.startsWith(prefix)) {
      throw new DbError("VALIDATION_ERROR", "poster must be an upload owned by you", "media");
    }
    const posterFile = readUpload(posterSafe);
    if (!posterFile || !isAllowedImageMime(posterFile.mime)) {
      throw new DbError("VALIDATION_ERROR", "poster must be an image upload you own", "media");
    }
    poster = posterSafe;
  }
  return {
    kind,
    path: safe,
    mime: m.mime,
    position: Number.isFinite(m.position) ? m.position : fallbackPosition,
    bytes: m.bytes ?? null,
    duration_ms: kind === "video" ? (m.duration_ms ?? null) : null,
    poster_path: poster,
  };
}

export function createPost(authorId: number, body: string, input: Omit<CreatePostInput, "body"> = {}): PostView {
  const text = checkBody(body);
  let media_path: string | null = input.media_path ?? null;
  let media_mime: string | null = input.media_mime ?? null;
  if (media_path === "") media_path = null;
  if (media_mime === "") media_mime = null;
  if ((media_path === null) !== (media_mime === null)) {
    throw new DbError("VALIDATION_ERROR", "media_path and media_mime must be set together", "media_path");
  }
  if (media_path !== null && media_mime !== null) {
    media_path = validateOwnedMedia(authorId, media_path, media_mime);
  }

  const mediaItems = (input.media ?? []).slice(0, 8);
  const normalizedMedia: MediaInsertInput[] = [];
  for (let i = 0; i < mediaItems.length; i++) {
    normalizedMedia.push(normalizeMediaItem(authorId, mediaItems[i]!, i));
  }

  // Single legacy media_path also lands in the normalized media table.
  if (normalizedMedia.length === 0 && media_path && media_mime) {
    const kind = media_mime.startsWith("video/") ? "video" : "image";
    normalizedMedia.push(
      normalizeMediaItem(
        authorId,
        {
          kind,
          path: media_path,
          mime: media_mime,
          position: 0,
          bytes: null,
          duration_ms: null,
          poster_path: null,
        },
        0,
      ),
    );
  }

  // Legacy posts.media_* may still be image-only on upgraded DBs (001 CHECK).
  // Mirror the first image; video-only posts leave legacy columns null and use media[].
  const firstImage = normalizedMedia.find((m) => m.kind === "image");
  if (firstImage) {
    media_path = firstImage.path;
    media_mime = firstImage.mime;
  } else {
    media_path = null;
    media_mime = null;
  }

  const quote_of_post_id: number | null = input.quote_of_post_id ?? null;
  if (quote_of_post_id !== null) {
    if (!Number.isSafeInteger(quote_of_post_id) || quote_of_post_id < 1) {
      throw new DbError("VALIDATION_ERROR", "quote_of_post_id must be a positive integer", "quote_of_post_id");
    }
    if (!postExists(quote_of_post_id)) throw new DbError("NOT_FOUND", "Quoted post not found");
  }

  const params = {
    author_id: authorId,
    body: text,
    media_path,
    media_mime,
    quote_of_post_id,
  };
  const info = mapConstraintErrors(() => getDb().prepare(SQL.insertPost).run(params), "Author not found");
  const postId = Number(info.lastInsertRowid);
  if (normalizedMedia.length > 0) insertMediaForPost(getDb(), postId, normalizedMedia);
  linkHashtagsForPost(postId, text);
  createMentionsFromBody({ actorId: authorId, body: text, postId, commentId: null });
  if (quote_of_post_id !== null) {
    const author = getDb().prepare(SQL.postAuthor).get({ post_id: quote_of_post_id }) as { author_id: number };
    insertNotification({
      user_id: author.author_id,
      actor_id: authorId,
      type: "quote",
      post_id: postId,
      comment_id: null,
    });
  }
  return getPost(postId, authorId).post!;
}

export type MutatePostResult =
  | { status: "not_found" }
  | { status: "forbidden" }
  | { status: "ok"; post: PostView; trace: QueryTrace[] };

/** Author-only body edit. Sets edited_at and re-links hashtags / @mentions from the new body. */
export function updatePost(postId: number, requesterId: number, body: string): MutatePostResult {
  const text = checkBody(body);
  const db = getDb();
  const row = db.prepare(SQL.postAuthor).get({ post_id: postId }) as { author_id: number } | undefined;
  if (!row) return { status: "not_found" };
  if (row.author_id !== requesterId) return { status: "forbidden" };

  const params = { post_id: postId, author_id: requesterId, body: text };
  const info = mapConstraintErrors(() => db.prepare(SQL.updatePost).run(params), "Post not found");
  if (info.changes !== 1) return { status: "not_found" };

  db.prepare(SQL.clearPostHashtags).run({ post_id: postId });
  db.prepare(SQL.clearPostMentions).run({ post_id: postId });
  linkHashtagsForPost(postId, text);
  createMentionsFromBody({ actorId: requesterId, body: text, postId, commentId: null });

  const { post, trace } = getPost(postId, requesterId);
  return {
    status: "ok",
    post: post!,
    trace: [
      {
        label: "Edit post #" + postId,
        sql: SQL.updatePost,
        params,
        columns: ["post_id", "author_id", "changes", "edited_at"],
        rows: [{ post_id: postId, author_id: requesterId, changes: info.changes, edited_at: post!.edited_at }],
        note: "Author-only UPDATE sets body + edited_at. Hashtags and @mentions are cleared and re-extracted from the new body.",
      },
      {
        ...trace,
        label: "Post after edit",
      },
    ],
  };
}

export type DeletePostResult =
  | { status: "not_found" }
  | { status: "forbidden" }
  | { status: "deleted"; trace: QueryTrace[] };

/** Delete a post owned by requesterId. Counts likes/comments before DELETE for the CASCADE trace. */
export function deletePost(postId: number, requesterId: number): DeletePostResult {
  const db = getDb();
  const row = db.prepare(SQL.postAuthor).get({ post_id: postId }) as { author_id: number } | undefined;
  if (!row) return { status: "not_found" };
  if (row.author_id !== requesterId) return { status: "forbidden" };

  const mediaRow = db.prepare("SELECT media_path FROM posts WHERE id = @post_id").get({ post_id: postId }) as
    | { media_path: string | null }
    | undefined;
  // Capture paths before DELETE (media rows CASCADE away with the post).
  const mediaRows = db
    .prepare("SELECT path, poster_path FROM media WHERE post_id = @post_id")
    .all({ post_id: postId }) as { path: string; poster_path: string | null }[];
  const likesRemoved = (db.prepare(SQL.countLikesOnPost).get({ post_id: postId }) as { n: number }).n;
  const commentsRemoved = (db.prepare(SQL.countCommentsOnPost).get({ post_id: postId }) as { n: number }).n;
  const repostsRemoved = (db.prepare(SQL.countRepostsOnPost).get({ post_id: postId }) as { n: number }).n;
  const bookmarksRemoved = (db.prepare(SQL.countBookmarksOnPost).get({ post_id: postId }) as { n: number }).n;
  const info = db.prepare(SQL.deletePost).run({ post_id: postId, author_id: requesterId });
  if (info.changes !== 1) return { status: "not_found" };
  for (const m of mediaRows) {
    tryDeleteUpload(m.path);
    tryDeleteUpload(m.poster_path);
  }
  tryDeleteUpload(mediaRow?.media_path);

  const params = { post_id: postId, author_id: requesterId };
  return {
    status: "deleted",
    trace: [
      {
        label: "Delete post #" + postId,
        sql:
          "-- 1. Ownership check\n" +
          SQL.postAuthor +
          ";\n\n-- 2. Delete (author_id guard repeated)\n" +
          SQL.deletePost +
          ";",
        params,
        columns: ["post_id", "author_id", "changes"],
        rows: [{ post_id: postId, author_id: requesterId, changes: info.changes }],
        note: "Only the author can delete. The DELETE repeats the author_id check. Local media file is unlinked after DELETE.",
      },
      {
        label: "ON DELETE CASCADE: rows removed with the post",
        sql:
          "-- Foreign keys (PRAGMA foreign_keys = ON):\n" +
          "--   likes.post_id / comments.post_id / reposts.post_id / bookmarks.post_id\n" +
          "--   REFERENCES posts(id) ON DELETE CASCADE\n\n" +
          "-- Counts taken immediately before DELETE (actual rows SQLite cascades):\n" +
          SQL.countLikesOnPost +
          ";\n" +
          SQL.countCommentsOnPost +
          ";\n" +
          SQL.countRepostsOnPost +
          ";\n" +
          SQL.countBookmarksOnPost +
          ";",
        params: { post_id: postId },
        columns: ["table", "rows_removed", "removed_by"],
        rows: [
          { table: "posts", rows_removed: 1, removed_by: "DELETE statement" },
          { table: "likes", rows_removed: likesRemoved, removed_by: "ON DELETE CASCADE" },
          { table: "comments", rows_removed: commentsRemoved, removed_by: "ON DELETE CASCADE" },
          { table: "reposts", rows_removed: repostsRemoved, removed_by: "ON DELETE CASCADE" },
          { table: "bookmarks", rows_removed: bookmarksRemoved, removed_by: "ON DELETE CASCADE" },
        ],
        note:
          "likes_removed=" +
          likesRemoved +
          ", comments_removed=" +
          commentsRemoved +
          ", reposts_removed=" +
          repostsRemoved +
          ", bookmarks_removed=" +
          bookmarksRemoved +
          " (includes threaded replies). Cascades keep the database consistent without extra application DELETEs.",
      },
    ],
  };
}

export function createComment(
  postId: number,
  authorId: number,
  body: string,
  parentCommentId: number | null = null,
): { comment: CommentView; trace: QueryTrace[] } {
  const text = checkBody(body);
  if (!postExists(postId)) throw new DbError("NOT_FOUND", "Post not found");
  if (parentCommentId !== null) {
    const parent = getDb().prepare(SQL.commentPost).get({ comment_id: parentCommentId }) as { post_id: number } | undefined;
    if (!parent || parent.post_id !== postId) {
      throw new DbError("VALIDATION_ERROR", "Parent comment must belong to the same post", "parent_comment_id");
    }
  }
  const insertParams = { post_id: postId, author_id: authorId, parent_comment_id: parentCommentId, body: text };
  const info = mapConstraintErrors(() => getDb().prepare(SQL.insertComment).run(insertParams), "Post not found");
  const commentId = Number(info.lastInsertRowid);

  const authorRow = getDb().prepare(SQL.postAuthor).get({ post_id: postId }) as { author_id: number };
  insertNotification({
    user_id: authorRow.author_id,
    actor_id: authorId,
    type: "comment",
    post_id: postId,
    comment_id: commentId,
  });
  createMentionsFromBody({ actorId: authorId, body: text, postId: null, commentId });
  syncEngagementStatsRaw(getDb(), postId);
  rebuildUserInterestsRaw(getDb(), authorId);

  const { comments, raw, columns } = commentRows(SQL.commentById, { comment_id: commentId });
  const comment = comments[0];
  const thread = getComments(postId);

  const insertSql =
    (parentCommentId !== null
      ? "-- Parent must belong to the same post:\n" + SQL.commentPost + ";\n\n"
      : "") +
    SQL.insertComment;

  return {
    comment,
    trace: [
      {
        label: parentCommentId !== null ? "Insert reply to comment #" + parentCommentId : "Insert top-level comment",
        sql: insertSql,
        params: insertParams,
        columns,
        rows: raw,
        note:
          "parent_comment_id is a self-referencing FK (NULL for top-level). author_id comes from the verified session, never the request body. A comment notification is inserted for the post author when actor ≠ author.",
      },
      {
        ...thread.trace,
        label: "Comment thread after insert (recursive CTE)",
      },
    ],
  };
}

export type MutateCommentResult =
  | { status: "not_found" }
  | { status: "forbidden" }
  | { status: "ok"; comment: CommentView; trace: QueryTrace[] };

export type DeleteCommentResult =
  | { status: "not_found" }
  | { status: "forbidden" }
  | { status: "deleted"; post_id: number; trace: QueryTrace[] };

/** Author-only comment edit. Sets edited_at and re-extracts @mentions. */
export function updateComment(commentId: number, requesterId: number, body: string): MutateCommentResult {
  const text = checkBody(body);
  const db = getDb();
  const row = db.prepare(SQL.commentAuthor).get({ comment_id: commentId }) as
    | { id: number; post_id: number; author_id: number }
    | undefined;
  if (!row) return { status: "not_found" };
  if (row.author_id !== requesterId) return { status: "forbidden" };

  const params = { comment_id: commentId, author_id: requesterId, body: text };
  const info = mapConstraintErrors(() => db.prepare(SQL.updateComment).run(params), "Comment not found");
  if (info.changes !== 1) return { status: "not_found" };

  db.prepare(SQL.clearCommentMentions).run({ comment_id: commentId });
  createMentionsFromBody({ actorId: requesterId, body: text, postId: null, commentId });

  const { comments, raw, columns } = commentRows(SQL.commentById, { comment_id: commentId });
  const comment = comments[0]!;
  return {
    status: "ok",
    comment,
    trace: [
      {
        label: "Edit comment #" + commentId,
        sql: SQL.updateComment,
        params,
        columns: ["comment_id", "author_id", "changes", "edited_at"],
        rows: [{ comment_id: commentId, author_id: requesterId, changes: info.changes, edited_at: comment.edited_at }],
        note: "Author-only UPDATE sets body + edited_at. @mentions are cleared and re-extracted.",
      },
      {
        label: "Comment after edit",
        sql: SQL.commentById,
        params: { comment_id: commentId },
        columns,
        rows: raw,
      },
    ],
  };
}

/** Author-only comment delete. Child replies cascade via ON DELETE CASCADE. */
export function deleteComment(commentId: number, requesterId: number): DeleteCommentResult {
  const db = getDb();
  const row = db.prepare(SQL.commentAuthor).get({ comment_id: commentId }) as
    | { id: number; post_id: number; author_id: number }
    | undefined;
  if (!row) return { status: "not_found" };
  if (row.author_id !== requesterId) return { status: "forbidden" };

  const repliesRemoved = (db.prepare(SQL.countRepliesOnComment).get({ comment_id: commentId }) as { n: number }).n;
  const info = db.prepare(SQL.deleteComment).run({ comment_id: commentId, author_id: requesterId });
  if (info.changes !== 1) return { status: "not_found" };

  const params = { comment_id: commentId, author_id: requesterId };
  return {
    status: "deleted",
    post_id: row.post_id,
    trace: [
      {
        label: "Delete comment #" + commentId,
        sql:
          "-- 1. Ownership check\n" +
          SQL.commentAuthor +
          ";\n\n-- 2. Delete (author_id guard repeated)\n" +
          SQL.deleteComment +
          ";",
        params,
        columns: ["comment_id", "author_id", "post_id", "changes"],
        rows: [{ comment_id: commentId, author_id: requesterId, post_id: row.post_id, changes: info.changes }],
        note: "Only the author can delete. Nested replies cascade via comments.parent_comment_id ON DELETE CASCADE.",
      },
      {
        label: "ON DELETE CASCADE: replies removed with the comment",
        sql: SQL.countRepliesOnComment,
        params: { comment_id: commentId },
        columns: ["table", "rows_removed", "removed_by"],
        rows: [
          { table: "comments", rows_removed: 1, removed_by: "DELETE statement" },
          { table: "comments (replies)", rows_removed: repliesRemoved, removed_by: "ON DELETE CASCADE" },
        ],
        note: "replies_removed=" + repliesRemoved + " counted immediately before DELETE.",
      },
    ],
  };
}

function likeCount(postId: number) {
  return (getDb().prepare(SQL.likeCount).get({ post_id: postId }) as { like_count: number }).like_count;
}

export function likePost(userId: number, postId: number) {
  if (!postExists(postId)) throw new DbError("NOT_FOUND", "Post not found");
  const params = { user_id: userId, post_id: postId };
  const info = mapConstraintErrors(() => getDb().prepare(SQL.likePost).run(params), "Post not found");
  if (info.changes === 1) {
    const author = getDb().prepare(SQL.postAuthor).get({ post_id: postId }) as { author_id: number };
    insertNotification({
      user_id: author.author_id,
      actor_id: userId,
      type: "like",
      post_id: postId,
      comment_id: null,
    });
  }
  const like_count = likeCount(postId);
  if (info.changes === 1) {
    syncEngagementStatsRaw(getDb(), postId);
    rebuildUserInterestsRaw(getDb(), userId);
  }
  return {
    post_id: postId,
    liked_by_me: true,
    like_count,
    trace: [
      {
        label: "Like post #" + postId,
        sql: SQL.likePost,
        params,
        columns: ["user_id", "post_id", "changes", "like_count"],
        rows: [{ user_id: userId, post_id: postId, changes: info.changes, like_count }],
        note:
          info.changes === 0
            ? "ON CONFLICT DO NOTHING: already liked (idempotent). like_count unchanged."
            : "INSERT added one likes row + a like notification; synced post_stats_lifetime.likes + user_interest.",
      },
    ] satisfies QueryTrace[],
  };
}

export function unlikePost(userId: number, postId: number) {
  if (!postExists(postId)) throw new DbError("NOT_FOUND", "Post not found");
  const params = { user_id: userId, post_id: postId };
  const info = mapConstraintErrors(() => getDb().prepare(SQL.unlikePost).run(params), "Post not found");
  const like_count = likeCount(postId);
  if (info.changes === 1) {
    syncEngagementStatsRaw(getDb(), postId);
    rebuildUserInterestsRaw(getDb(), userId);
  }
  return {
    post_id: postId,
    liked_by_me: false,
    like_count,
    trace: [
      {
        label: "Unlike post #" + postId,
        sql: SQL.unlikePost,
        params,
        columns: ["user_id", "post_id", "changes", "like_count"],
        rows: [{ user_id: userId, post_id: postId, changes: info.changes, like_count }],
        note:
          info.changes === 0
            ? "No matching likes row (idempotent unlike)."
            : "DELETE removed the likes row; synced post_stats_lifetime.likes + user_interest.",
      },
    ] satisfies QueryTrace[],
  };
}

function repostCount(postId: number) {
  return (getDb().prepare(SQL.repostCount).get({ post_id: postId }) as { repost_count: number }).repost_count;
}

export function repostPost(userId: number, postId: number) {
  if (!postExists(postId)) throw new DbError("NOT_FOUND", "Post not found");
  const params = { user_id: userId, post_id: postId };
  const info = mapConstraintErrors(() => getDb().prepare(SQL.repostPost).run(params), "Post not found");
  if (info.changes === 1) {
    const author = getDb().prepare(SQL.postAuthor).get({ post_id: postId }) as { author_id: number };
    insertNotification({
      user_id: author.author_id,
      actor_id: userId,
      type: "repost",
      post_id: postId,
      comment_id: null,
    });
  }
  const repost_count = repostCount(postId);
  if (info.changes === 1) {
    syncEngagementStatsRaw(getDb(), postId);
    rebuildUserInterestsRaw(getDb(), userId);
  }
  return {
    post_id: postId,
    reposted_by_me: true,
    repost_count,
    trace: [
      {
        label: "Repost #" + postId,
        sql: SQL.repostPost,
        params,
        columns: ["user_id", "post_id", "changes", "repost_count"],
        rows: [{ user_id: userId, post_id: postId, changes: info.changes, repost_count }],
        note:
          info.changes === 0
            ? "ON CONFLICT DO NOTHING: already reposted (idempotent)."
            : "INSERT added one reposts row + notification; synced post_stats_lifetime.reposts + user_interest.",
      },
    ] satisfies QueryTrace[],
  };
}

export function unrepostPost(userId: number, postId: number) {
  if (!postExists(postId)) throw new DbError("NOT_FOUND", "Post not found");
  const params = { user_id: userId, post_id: postId };
  const info = mapConstraintErrors(() => getDb().prepare(SQL.unrepostPost).run(params), "Post not found");
  const repost_count = repostCount(postId);
  if (info.changes === 1) {
    syncEngagementStatsRaw(getDb(), postId);
    rebuildUserInterestsRaw(getDb(), userId);
  }
  return {
    post_id: postId,
    reposted_by_me: false,
    repost_count,
    trace: [
      {
        label: "Undo repost #" + postId,
        sql: SQL.unrepostPost,
        params,
        columns: ["user_id", "post_id", "changes", "repost_count"],
        rows: [{ user_id: userId, post_id: postId, changes: info.changes, repost_count }],
        note:
          info.changes === 0
            ? "No matching reposts row (idempotent unrepost)."
            : "DELETE removed the reposts row; synced post_stats_lifetime.reposts + user_interest.",
      },
    ] satisfies QueryTrace[],
  };
}

export function bookmarkPost(userId: number, postId: number) {
  if (!postExists(postId)) throw new DbError("NOT_FOUND", "Post not found");
  const params = { user_id: userId, post_id: postId };
  const info = mapConstraintErrors(() => getDb().prepare(SQL.bookmarkPost).run(params), "Post not found");
  return {
    post_id: postId,
    bookmarked_by_me: true,
    trace: [
      {
        label: "Bookmark post #" + postId,
        sql: SQL.bookmarkPost,
        params,
        columns: ["user_id", "post_id", "changes"],
        rows: [{ user_id: userId, post_id: postId, changes: info.changes }],
        note:
          info.changes === 0
            ? "ON CONFLICT DO NOTHING: already bookmarked (idempotent). Bookmarks are private — no notification."
            : "INSERT added one bookmarks row. Saved posts are private to the viewer.",
      },
    ] satisfies QueryTrace[],
  };
}

export function unbookmarkPost(userId: number, postId: number) {
  if (!postExists(postId)) throw new DbError("NOT_FOUND", "Post not found");
  const params = { user_id: userId, post_id: postId };
  const info = mapConstraintErrors(() => getDb().prepare(SQL.unbookmarkPost).run(params), "Post not found");
  return {
    post_id: postId,
    bookmarked_by_me: false,
    trace: [
      {
        label: "Remove bookmark #" + postId,
        sql: SQL.unbookmarkPost,
        params,
        columns: ["user_id", "post_id", "changes"],
        rows: [{ user_id: userId, post_id: postId, changes: info.changes }],
        note:
          info.changes === 0
            ? "No matching bookmarks row (idempotent unbookmark)."
            : "DELETE removed the bookmarks row.",
      },
    ] satisfies QueryTrace[],
  };
}

/** Viewer's saved posts, newest bookmark first (keyset on bookmark created_at + post_id). */
export function getBookmarks(
  viewerId: number,
  opts: { limit?: number; cursor?: FeedCursor | null } = {},
): { posts: PostView[]; next_cursor: string | null; trace: QueryTrace } {
  const limit = clampLimit(opts.limit);
  const params = {
    viewer: viewerId,
    limit: limit + 1,
    cursor_created_at: opts.cursor?.created_at ?? null,
    cursor_id: opts.cursor?.id ?? null,
  };
  const { posts, raw, columns } = postRows(SQL.bookmarks, params);
  const hasMore = posts.length > limit;
  const page = posts.slice(0, limit);
  let next_cursor: string | null = null;
  if (hasMore && page.length > 0) {
    const last = page[page.length - 1]!;
    const row = getDb().prepare(SQL.bookmarkCursor).get({ viewer: viewerId, post_id: last.id }) as
      | { created_at: string }
      | undefined;
    if (row) next_cursor = encodeFeedCursor({ created_at: row.created_at, id: last.id });
  }
  return {
    posts: page,
    next_cursor,
    trace: {
      label: "Bookmarks",
      sql: SQL.bookmarks,
      params,
      columns,
      rows: raw.slice(0, limit),
      note: "Private saved posts for @viewer. Keyset on bookmarks.(created_at, post_id).",
    },
  };
}

function followerCount(userId: number) {
  return (getDb().prepare(SQL.followerCount).get({ user_id: userId }) as { follower_count: number }).follower_count;
}

function isBlockedEitherWay(a: number, b: number): boolean {
  return Boolean(getDb().prepare(SQL.isBlockedEitherWay).get({ a, b }));
}

function followTarget(followerId: number, username: string) {
  const target = getUserByUsername(username);
  if (!target) throw new DbError("NOT_FOUND", "User not found");
  if (target.id === followerId) throw new DbError("VALIDATION_ERROR", "You cannot follow yourself", "username");
  if (isBlockedEitherWay(followerId, target.id)) {
    throw new DbError("FORBIDDEN", "Cannot follow while a block exists between these accounts");
  }
  return target;
}

export function followUser(followerId: number, username: string) {
  const target = followTarget(followerId, username);
  const params = { follower_id: followerId, followee_id: target.id };
  const info = mapConstraintErrors(() => getDb().prepare(SQL.followUser).run(params), "User not found");
  if (info.changes === 1) {
    insertNotification({
      user_id: target.id,
      actor_id: followerId,
      type: "follow",
      post_id: null,
      comment_id: null,
    });
  }
  const follower_count = followerCount(target.id);
  return {
    username: target.username,
    is_following: true,
    follower_count,
    trace: [
      {
        label: "Follow @" + target.username,
        sql: SQL.followUser,
        params,
        columns: ["follower_id", "followee_id", "changes", "follower_count"],
        rows: [{ ...params, changes: info.changes, follower_count }],
        note:
          info.changes === 0
            ? "ON CONFLICT DO NOTHING: already following (idempotent)."
            : "INSERT added a follows row + a follow notification for the followee.",
      },
    ] satisfies QueryTrace[],
  };
}

export function unfollowUser(followerId: number, username: string) {
  const target = followTarget(followerId, username);
  const params = { follower_id: followerId, followee_id: target.id };
  const info = mapConstraintErrors(() => getDb().prepare(SQL.unfollowUser).run(params), "User not found");
  const follower_count = followerCount(target.id);
  return {
    username: target.username,
    is_following: false,
    follower_count,
    trace: [
      {
        label: "Unfollow @" + target.username,
        sql: SQL.unfollowUser,
        params,
        columns: ["follower_id", "followee_id", "changes", "follower_count"],
        rows: [{ ...params, changes: info.changes, follower_count }],
        note: info.changes === 0 ? "No matching follows row (idempotent unfollow)." : "DELETE removed the follows row.",
      },
    ] satisfies QueryTrace[],
  };
}

// ---------------------------------------------------------------------------
// Hashtags / mentions / notifications (side effects + reads)
// ---------------------------------------------------------------------------

const MENTION_RE = /@([a-z0-9_]{3,30})\b/gi;

/** Strip FTS operators; keep alphanumeric tokens; prefix-match with AND. */
export function buildFtsQuery(raw: string): string | null {
  const tokens = raw
    .trim()
    .toLowerCase()
    .replace(/#/g, " ")
    .split(/[^a-z0-9_]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0)
    .slice(0, 8);
  if (tokens.length === 0) return null;
  return tokens.map((t) => t + "*").join(" AND ");
}

/** @deprecated use parseHashtags — kept as alias for call sites. */
function extractHashtags(body: string): string[] {
  return parseHashtags(body, HASHTAG_MAX_PER_POST);
}

function extractMentions(body: string): string[] {
  const found = new Set<string>();
  for (const m of body.matchAll(MENTION_RE)) {
    found.add(m[1].toLowerCase());
  }
  return [...found];
}

function linkHashtagsForPost(postId: number, body: string) {
  const db = getDb();
  for (const tag of extractHashtags(body)) {
    db.prepare(SQL.upsertHashtag).run({ tag });
    const row = db.prepare(SQL.hashtagByTag).get({ tag }) as { id: number } | undefined;
    if (row) db.prepare(SQL.linkPostHashtag).run({ post_id: postId, hashtag_id: row.id });
  }
}

function insertNotification(input: {
  user_id: number;
  actor_id: number;
  type: NotificationType;
  post_id: number | null;
  comment_id: number | null;
}) {
  if (input.user_id === input.actor_id) return;
  try {
    getDb().prepare(SQL.insertNotification).run(input);
  } catch {
    /* FK / CHECK failures are non-fatal for notification side effects */
  }
}

function createMentionsFromBody(opts: {
  actorId: number;
  body: string;
  postId: number | null;
  commentId: number | null;
}) {
  const db = getDb();
  for (const username of extractMentions(opts.body)) {
    const user = getUserByUsername(username);
    if (!user || user.id === opts.actorId) continue;
    db.prepare(SQL.insertMention).run({
      mentioned_user_id: user.id,
      post_id: opts.postId,
      comment_id: opts.commentId,
    });
    insertNotification({
      user_id: user.id,
      actor_id: opts.actorId,
      type: "mention",
      post_id: opts.postId,
      comment_id: opts.commentId,
    });
  }
}

export function searchUsers(
  q: string,
  viewerId: Viewer,
  limit = 20,
): { users: SuggestedUser[]; fts_query: string | null; trace: QueryTrace } {
  const fts = buildFtsQuery(q);
  const lim = clampLimit(limit);
  if (!fts) {
    return {
      users: [],
      fts_query: null,
      trace: {
        label: "Search users (empty query)",
        sql: SQL.searchUsers,
        params: { q: null, viewer: viewerId ?? null, limit: lim },
        columns: [],
        rows: [],
        note: "FTS5 MATCH needs at least one alphanumeric token.",
      },
    };
  }
  const params = { q: fts, viewer: viewerId ?? null, limit: lim };
  const rows = getDb().prepare(SQL.searchUsers).all(params) as Record<string, unknown>[];
  const users: SuggestedUser[] = rows.map((r) => ({
    ...publicUser(r),
    is_following: Boolean(r.is_following),
    follower_count: r.follower_count as number,
  }));
  return {
    users,
    fts_query: fts,
    trace: {
      label: "Search users (FTS5)",
      sql: SQL.searchUsers,
      params,
      columns: rows[0] ? Object.keys(rows[0]) : [],
      rows,
      note: "users_fts MATCH with content=users. Client q is tokenized into a safe FTS expression (no operator injection).",
    },
  };
}

export function searchPosts(
  q: string,
  viewerId: Viewer,
  limit = 20,
): { posts: PostView[]; fts_query: string | null; trace: QueryTrace } {
  const fts = buildFtsQuery(q);
  const lim = clampLimit(limit);
  if (!fts) {
    return {
      posts: [],
      fts_query: null,
      trace: {
        label: "Search posts (empty query)",
        sql: SQL.searchPosts,
        params: { q: null, viewer: viewerId ?? null, limit: lim },
        columns: [],
        rows: [],
        note: "FTS5 MATCH needs at least one alphanumeric token.",
      },
    };
  }
  const params = { q: fts, viewer: viewerId ?? null, limit: lim };
  const { posts, raw, columns } = postRows(SQL.searchPosts, params);
  return {
    posts,
    fts_query: fts,
    trace: {
      label: "Search posts (FTS5)",
      sql: SQL.searchPosts,
      params,
      columns,
      rows: raw,
      note: "posts_fts MATCH on body; joined back to posts + users for PostView.",
    },
  };
}

export function searchHashtags(q: string, limit = 20): { hashtags: HashtagView[]; fts_query: string | null; trace: QueryTrace } {
  const fts = buildFtsQuery(q.replace(/^#/, ""));
  const lim = clampLimit(limit);
  if (!fts) {
    return {
      hashtags: [],
      fts_query: null,
      trace: {
        label: "Search hashtags (empty query)",
        sql: SQL.searchHashtags,
        params: { q: null, limit: lim },
        columns: [],
        rows: [],
        note: "FTS5 MATCH needs at least one alphanumeric token.",
      },
    };
  }
  const params = { q: fts, limit: lim };
  const rows = getDb().prepare(SQL.searchHashtags).all(params) as Record<string, unknown>[];
  const hashtags: HashtagView[] = rows.map((r) => ({
    id: r.id as number,
    tag: r.tag as string,
    created_at: r.created_at as string,
    post_count: r.post_count as number,
  }));
  return {
    hashtags,
    fts_query: fts,
    trace: {
      label: "Search hashtags (FTS5)",
      sql: SQL.searchHashtags,
      params,
      columns: rows[0] ? Object.keys(rows[0]) : [],
      rows,
      note: "hashtags_fts MATCH; post_count from post_hashtags.",
    },
  };
}

export function getTrendingHashtags(
  limit = 10,
  opts: { windowHours?: number } = {},
): { hashtags: HashtagView[]; trace: QueryTrace } {
  const lim = Math.max(1, Math.min(50, Math.floor(limit || 10)));
  const window_hours = Math.max(1, Math.min(24 * 30, Math.floor(opts.windowHours ?? 168)));
  const params = { limit: lim, window_hours };
  const rows = getDb().prepare(SQL.trendingHashtags).all(params) as Record<string, unknown>[];
  const hashtags: HashtagView[] = rows.map((r) => ({
    id: r.id as number,
    tag: r.tag as string,
    created_at: r.created_at as string,
    post_count: r.post_count as number,
  }));
  return {
    hashtags,
    trace: {
      label: "Trending hashtags (time-windowed, recent-weighted)",
      sql: SQL.trendingHashtags,
      params,
      columns: rows[0] ? Object.keys(rows[0]) : ["id", "tag", "created_at", "post_count", "trend_score"],
      rows,
      note:
        "Window = last " +
        window_hours +
        "h. Score = Σ weight(age): ≤24h→4, ≤72h→2, else→1. Ordered by trend_score then post_count.",
    },
  };
}

export function getPostsByHashtag(
  tag: string,
  viewerId: Viewer,
  opts: { limit?: number; cursor?: FeedCursor | null } = {},
): { posts: PostView[]; next_cursor: string | null; trace: QueryTrace } {
  const normalized = normalizeTag(tag);
  if (!normalized) {
    throw new DbError("VALIDATION_ERROR", "Invalid hashtag", "tag");
  }
  const limit = clampLimit(opts.limit);
  const params = {
    tag: normalized,
    viewer: viewerId ?? null,
    limit: limit + 1,
    cursor_created_at: opts.cursor?.created_at ?? null,
    cursor_id: opts.cursor?.id ?? null,
  };
  const { posts, raw, columns } = postRows(SQL.postsByHashtag, params);
  const hasMore = posts.length > limit;
  const page = posts.slice(0, limit);
  const last = page[page.length - 1];
  return {
    posts: page,
    next_cursor: hasMore && last ? encodeFeedCursor({ created_at: last.created_at, id: last.id }) : null,
    trace: {
      label: "Posts with #" + normalized,
      sql: SQL.postsByHashtag,
      params,
      columns,
      rows: raw.slice(0, limit),
      note: "Join posts → post_hashtags → hashtags; keyset on (created_at, id).",
    },
  };
}

function notificationRows(sql: string, params: Record<string, unknown>) {
  const stmt = getDb().prepare(sql).raw(true);
  const columns = stmt.columns().map((c, i) => (i === 6 ? "actor_id" : i === 11 ? "actor_created_at" : c.name));
  const rows = stmt.all(params) as unknown[][];
  const notifications: NotificationView[] = rows.map((v) => ({
    id: v[0] as number,
    type: v[1] as NotificationType,
    post_id: v[2] as number | null,
    comment_id: v[3] as number | null,
    read_at: v[4] as string | null,
    created_at: v[5] as string,
    actor: {
      id: v[6] as number,
      username: v[7] as string,
      display_name: v[8] as string,
      bio: v[9] as string | null,
      avatar_url: v[10] as string | null,
      created_at: v[11] as string,
    },
  }));
  const raw = rows.map((v) => Object.fromEntries(columns.map((c, i) => [c, v[i]])));
  return { notifications, raw, columns };
}

export function getNotifications(
  viewerId: number,
  opts: { limit?: number; cursor?: FeedCursor | null } = {},
): { notifications: NotificationView[]; next_cursor: string | null; unread_count: number; trace: QueryTrace } {
  const limit = clampLimit(opts.limit);
  const params = {
    viewer: viewerId,
    limit: limit + 1,
    cursor_created_at: opts.cursor?.created_at ?? null,
    cursor_id: opts.cursor?.id ?? null,
  };
  const { notifications, raw, columns } = notificationRows(SQL.notifications, params);
  const hasMore = notifications.length > limit;
  const page = notifications.slice(0, limit);
  const last = page[page.length - 1];
  const unread_count = (
    getDb().prepare(SQL.unreadNotificationCount).get({ viewer: viewerId }) as { unread_count: number }
  ).unread_count;
  return {
    notifications: page,
    next_cursor: hasMore && last ? encodeFeedCursor({ created_at: last.created_at, id: last.id }) : null,
    unread_count,
    trace: {
      label: "Notifications inbox",
      sql: SQL.notifications,
      params,
      columns,
      rows: raw.slice(0, limit),
      note: "Keyset on (created_at, id). Types: like, follow, comment, mention (plus seed demos for repost/quote/message).",
    },
  };
}

export function getUnreadNotificationCount(viewerId: number): { unread_count: number; trace: QueryTrace } {
  const params = { viewer: viewerId };
  const unread_count = (getDb().prepare(SQL.unreadNotificationCount).get(params) as { unread_count: number }).unread_count;
  return {
    unread_count,
    trace: {
      label: "Unread notification count",
      sql: SQL.unreadNotificationCount,
      params,
      columns: ["unread_count"],
      rows: [{ unread_count }],
      note: "Badge = COUNT(*) WHERE read_at IS NULL. Refreshed on navigation (no realtime).",
    },
  };
}

export function markNotificationsRead(
  viewerId: number,
  ids?: number[] | null,
): { marked: number; unread_count: number; trace: QueryTrace } {
  const db = getDb();
  let marked = 0;
  let sql: string = SQL.markAllNotificationsRead;
  let params: Record<string, unknown> = { viewer: viewerId };
  if (ids && ids.length > 0) {
    const unique = [...new Set(ids.filter((n) => Number.isSafeInteger(n) && n > 0))].slice(0, 100);
    const stmt = db.prepare(SQL.markNotificationRead);
    const tx = db.transaction((list: number[]) => {
      for (const id of list) marked += stmt.run({ viewer: viewerId, id }).changes;
    });
    tx(unique);
    sql = SQL.markNotificationRead;
    params = { viewer: viewerId, ids: unique };
  } else {
    marked = db.prepare(SQL.markAllNotificationsRead).run({ viewer: viewerId }).changes;
  }
  const unread_count = (db.prepare(SQL.unreadNotificationCount).get({ viewer: viewerId }) as { unread_count: number })
    .unread_count;
  return {
    marked,
    unread_count,
    trace: {
      label: ids && ids.length > 0 ? "Mark selected notifications read" : "Mark all notifications read",
      sql,
      params,
      columns: ["marked", "unread_count"],
      rows: [{ marked, unread_count }],
      note: "Sets read_at = now() for unread rows owned by the viewer.",
    },
  };
}

// ---------------------------------------------------------------------------
// User lookup
// ---------------------------------------------------------------------------

export function getUserById(id: number): UserPrivate | null {
  return (getDb().prepare(SQL.userById).get({ id }) as UserPrivate | undefined) ?? null;
}

export function getUserByUsername(username: string): UserPrivate | null {
  return (getDb().prepare(SQL.userByUsername).get({ username: username.toLowerCase() }) as UserPrivate | undefined) ?? null;
}

export function getUserByEmail(email: string): UserPrivate | null {
  return (
    (getDb().prepare(SQL.userByEmail).get({ email: email.trim().toLowerCase() }) as UserPrivate | undefined) ?? null
  );
}

export function getUserTokenVersion(id: number): number {
  const row = getDb().prepare(SQL.userTokenVersion).get({ id }) as { token_version: number } | undefined;
  return row?.token_version ?? -1;
}

/** For login only. Accepts a username or an email. Contains password_hash: never send to the client. */
export function findUserForLogin(login: string): LoginUser | null {
  return (getDb().prepare(SQL.loginLookup).get({ login: login.trim().toLowerCase() }) as LoginUser | undefined) ?? null;
}

export function getPasswordHashForUser(id: number): string | null {
  const row = getDb().prepare("SELECT password_hash FROM users WHERE id = @id").get({ id }) as
    | { password_hash: string }
    | undefined;
  return row?.password_hash ?? null;
}

/**
 * Change username (self). Caller must have verified the current password.
 * Returns the updated public user + real SQL trace.
 */
export function changeUsername(
  userId: number,
  newUsername: string,
): { user: PublicUser; trace: QueryTrace } {
  const username = newUsername.trim().toLowerCase();
  const params = { id: userId, username };
  try {
    const info = getDb().prepare(SQL.updateUsername).run(params);
    if (info.changes !== 1) throw new DbError("NOT_FOUND", "User not found");
  } catch (err) {
    if (err instanceof DbError) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("UNIQUE constraint failed: users.username")) {
      throw new DbError("CONFLICT", "Username is taken", "username");
    }
    if (msg.includes("CHECK constraint failed")) {
      throw new DbError("VALIDATION_ERROR", "Invalid username", "username");
    }
    throw err;
  }
  const user = getUserById(userId)!;
  return {
    user: {
      id: user.id,
      username: user.username,
      display_name: user.display_name,
      bio: user.bio,
      avatar_url: user.avatar_url,
      created_at: user.created_at,
    },
    trace: {
      label: "Change username",
      sql: SQL.updateUsername,
      params,
      columns: ["id", "username", "changes"],
      rows: [{ id: userId, username, changes: 1 }],
      note: "Requires re-entering the current password. Uniqueness is enforced by UNIQUE(username).",
    },
  };
}

/**
 * Set a new password hash and bump token_version (invalidates other sessions).
 * Returns the new token_version.
 */
export function changePasswordHash(
  userId: number,
  passwordHash: string,
): { token_version: number; trace: QueryTrace } {
  const params = { id: userId, password_hash: passwordHash };
  const info = getDb().prepare(SQL.updatePasswordAndBumpTv).run(params);
  if (info.changes !== 1) throw new DbError("NOT_FOUND", "User not found");
  const token_version = getUserTokenVersion(userId);
  return {
    token_version,
    trace: {
      label: "Change password + bump token_version",
      sql: SQL.updatePasswordAndBumpTv,
      params: { id: userId, password_hash: "(bcrypt hash)" },
      columns: ["id", "token_version", "changes"],
      rows: [{ id: userId, token_version, changes: 1 }],
      note: "password_hash replaced with a fresh bcrypt hash; token_version++ so older JWT tv claims fail.",
    },
  };
}

export function createPasswordResetToken(
  userId: number,
  tokenHash: string,
  expiresAtIso: string,
): { id: number; trace: QueryTrace } {
  const params = { user_id: userId, token_hash: tokenHash, expires_at: expiresAtIso };
  const info = getDb().prepare(SQL.insertPasswordResetToken).run(params);
  return {
    id: Number(info.lastInsertRowid),
    trace: {
      label: "Insert password_reset_tokens row (hashed)",
      sql: SQL.insertPasswordResetToken,
      params: { user_id: userId, token_hash: tokenHash.slice(0, 8) + "…", expires_at: expiresAtIso },
      columns: ["id", "user_id", "expires_at"],
      rows: [{ id: Number(info.lastInsertRowid), user_id: userId, expires_at: expiresAtIso }],
      note: "Only the SHA-256 of the raw token is stored. Raw token goes in the outbox email link.",
    },
  };
}

export function findValidPasswordReset(tokenHash: string): {
  id: number;
  user_id: number;
  expires_at: string;
  used_at: string | null;
} | null {
  const row = getDb().prepare(SQL.findPasswordResetToken).get({ token_hash: tokenHash }) as
    | { id: number; user_id: number; expires_at: string; used_at: string | null }
    | undefined;
  if (!row) return null;
  if (row.used_at) return null;
  if (Date.parse(row.expires_at) <= Date.now()) return null;
  return row;
}

export function consumePasswordReset(id: number): boolean {
  const info = getDb().prepare(SQL.markPasswordResetUsed).run({ id });
  return info.changes === 1;
}

export function enqueueEmail(input: {
  kind: "password_reset" | "forgot_username";
  to_email: string;
  subject: string;
  body: string;
  meta?: Record<string, unknown>;
}): { id: number; trace: QueryTrace } {
  const meta_json = input.meta ? JSON.stringify(input.meta) : null;
  const params = {
    kind: input.kind,
    to_email: input.to_email,
    subject: input.subject,
    body: input.body,
    meta_json,
  };
  const info = getDb().prepare(SQL.insertEmailOutbox).run(params);
  return {
    id: Number(info.lastInsertRowid),
    trace: {
      label: "Enqueue fake email → email_outbox",
      sql: SQL.insertEmailOutbox,
      params: { ...params, body: "(body omitted in trace)" },
      columns: ["id", "kind", "to_email"],
      rows: [{ id: Number(info.lastInsertRowid), kind: input.kind, to_email: input.to_email }],
      note: "No SMTP. Browse /dev/outbox in local/dev to read the message.",
    },
  };
}

export function listEmailOutbox(limit = 50): { rows: EmailOutboxRow[]; trace: QueryTrace } {
  const lim = Math.min(Math.max(1, limit), 100);
  const rows = getDb().prepare(SQL.listEmailOutbox).all({ limit: lim }) as EmailOutboxRow[];
  return {
    rows,
    trace: {
      label: "List email_outbox",
      sql: SQL.listEmailOutbox,
      params: { limit: lim },
      columns: rows[0] ? Object.keys(rows[0]) : ["id", "kind", "to_email", "subject", "body", "meta_json", "created_at"],
      rows: rows as unknown as Record<string, unknown>[],
      note: "Dev-only fake mailbox. Production builds hide this unless DEBUG_ENDPOINTS=1.",
    },
  };
}

const DEFAULT_SETTINGS: Omit<UserSettings, "user_id" | "updated_at"> = {
  theme: "system",
  text_size: "default",
  reduced_motion: false,
  high_contrast: false,
  density: "comfortable",
};

function mapSettingsRow(r: {
  user_id: number;
  theme: AppearanceTheme;
  text_size: AppearanceTextSize;
  reduced_motion: number;
  high_contrast: number;
  density: AppearanceDensity;
  updated_at: string;
}): UserSettings {
  return {
    user_id: r.user_id,
    theme: r.theme,
    text_size: r.text_size,
    reduced_motion: r.reduced_motion === 1,
    high_contrast: r.high_contrast === 1,
    density: r.density,
    updated_at: r.updated_at,
  };
}

export function getSettingsForUser(userId: number): { settings: UserSettings; trace: QueryTrace } {
  const row = getDb().prepare(SQL.getUserSettings).get({ user_id: userId }) as
    | {
        user_id: number;
        theme: AppearanceTheme;
        text_size: AppearanceTextSize;
        reduced_motion: number;
        high_contrast: number;
        density: AppearanceDensity;
        updated_at: string;
      }
    | undefined;
  const settings = row
    ? mapSettingsRow(row)
    : { user_id: userId, ...DEFAULT_SETTINGS, updated_at: new Date(0).toISOString() };
  return {
    settings,
    trace: {
      label: "Load user_settings",
      sql: SQL.getUserSettings,
      params: { user_id: userId },
      columns: ["user_id", "theme", "text_size", "reduced_motion", "high_contrast", "density", "updated_at"],
      rows: [settings as unknown as Record<string, unknown>],
      note: row ? undefined : "No row yet — returning defaults (theme=system).",
    },
  };
}

export function upsertSettingsForUser(
  userId: number,
  input: {
    theme: AppearanceTheme;
    text_size: AppearanceTextSize;
    reduced_motion: boolean;
    high_contrast: boolean;
    density: AppearanceDensity;
  },
): { settings: UserSettings; trace: QueryTrace } {
  const params = {
    user_id: userId,
    theme: input.theme,
    text_size: input.text_size,
    reduced_motion: input.reduced_motion ? 1 : 0,
    high_contrast: input.high_contrast ? 1 : 0,
    density: input.density,
  };
  getDb().prepare(SQL.upsertUserSettings).run(params);
  const { settings } = getSettingsForUser(userId);
  return {
    settings,
    trace: {
      label: "Upsert user_settings",
      sql: SQL.upsertUserSettings,
      params,
      columns: ["user_id", "theme", "text_size", "reduced_motion", "high_contrast", "density"],
      rows: [params],
      note: "Logged-in prefs persist in SQLite; cookie mm_prefs mirrors them for no-flash boot.",
    },
  };
}

export function createUser(input: {
  username: string;
  email: string;
  password_hash: string;
  display_name: string;
}): UserPrivate {
  const username = input.username.trim().toLowerCase();
  const email = input.email.trim().toLowerCase();
  try {
    const info = getDb().prepare(SQL.insertUser).run({
      username,
      email,
      password_hash: input.password_hash,
      display_name: input.display_name.trim(),
    });
    return getUserById(Number(info.lastInsertRowid))!;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("UNIQUE constraint failed: users.username")) throw new DbError("CONFLICT", "Username is taken", "username");
    if (msg.includes("UNIQUE constraint failed: users.email")) throw new DbError("CONFLICT", "Email is already registered", "email");
    if (msg.includes("CHECK constraint failed")) throw new DbError("VALIDATION_ERROR", "Invalid user data");
    throw err;
  }
}

/**
 * Update profile fields for the authenticated user (self only).
 * avatar_url may be a http(s) URL, a site-relative path (incl. /api/media/…),
 * or null/empty to clear. Binary files are stored via POST /api/uploads.
 */
export function updateProfile(
  userId: number,
  input: { display_name: string; bio: string | null; avatar_url: string | null },
): { profile: ProfileView; trace: QueryTrace[] } {
  const display_name = input.display_name.trim();
  if (display_name.length < 1 || display_name.length > 50) {
    throw new DbError("VALIDATION_ERROR", "Display name must be 1-50 characters", "display_name");
  }
  let bio: string | null = input.bio;
  if (bio !== null && bio !== undefined) {
    if (typeof bio !== "string") throw new DbError("VALIDATION_ERROR", "Bio must be text", "bio");
    bio = bio.trim();
    if (bio.length === 0) bio = null;
    else if (bio.length > 280) throw new DbError("VALIDATION_ERROR", "Bio must be at most 280 characters", "bio");
  } else {
    bio = null;
  }
  let avatar_url: string | null = input.avatar_url;
  if (avatar_url === "" || avatar_url === undefined) avatar_url = null;

  const params = { id: userId, display_name, bio, avatar_url };
  const info = mapConstraintErrors(() => getDb().prepare(SQL.updateProfile).run(params), "User not found");
  if (info.changes !== 1) throw new DbError("NOT_FOUND", "User not found");

  const user = getUserById(userId)!;
  const { profile, trace } = getProfile(user.username, userId);
  return {
    profile: profile!,
    trace: [
      {
        label: "Update profile @" + user.username,
        sql: SQL.updateProfile,
        params,
        columns: ["id", "display_name", "bio", "avatar_url", "changes"],
        rows: [{ id: userId, display_name, bio, avatar_url, changes: info.changes }],
        note: "Self-only UPDATE of display_name, bio, avatar_url. Avatar accepts URL/path; binary upload storage lands in the media PR.",
      },
      { ...trace, label: "Profile after update" },
    ],
  };
}

export function inspectUsersTable(): QueryTrace {
  const rows = getDb().prepare(SQL.inspectUsersTable).all() as Record<string, unknown>[];
  return {
    label: "users table",
    sql: SQL.inspectUsersTable,
    params: {},
    columns: rows[0] ? Object.keys(rows[0]) : [],
    rows,
    note: "Only bcrypt hashes are stored, never plaintext passwords. Full table requires DEBUG_ENDPOINTS=1 (dev only).",
  };
}

/** Own-row educational view: password_hash for the logged-in user only (local/dev path). */
export function inspectOwnUserRow(userId: number): QueryTrace {
  const rows = getDb().prepare(SQL.inspectOwnUserRow).all({ id: userId }) as Record<string, unknown>[];
  return {
    label: "Your users-table row (stored password hash)",
    sql: SQL.inspectOwnUserRow,
    params: { id: userId },
    columns: rows[0] ? Object.keys(rows[0]) : ["id", "username", "email", "password_hash", "display_name", "created_at"],
    rows,
    note:
      "Local/dev only: you see your own row so Under the Hood can show the stored bcrypt hash without DEBUG_ENDPOINTS. Never enabled in production; never returns other users' hashes.",
  };
}

/** Message when neither DEBUG_ENDPOINTS nor a session is available (still non-production). */
export function usersTableUnavailableTrace(): QueryTrace {
  return {
    label: "users table (gated)",
    sql: SQL.inspectUsersTable,
    params: {},
    columns: [],
    rows: [],
    note:
      "Set DEBUG_ENDPOINTS=1 in .env.local (never in production) to inspect the full users table, or log in to see your own stored password_hash row.",
  };
}

// ---------------------------------------------------------------------------
// Direct messages (1:1, refresh-based — no realtime)
// ---------------------------------------------------------------------------

function checkMessageBody(body: unknown): string {
  if (typeof body !== "string") throw new DbError("VALIDATION_ERROR", "Body must be text", "body");
  const b = body.trim();
  if (b.length < 1 || b.length > 2000) {
    throw new DbError("VALIDATION_ERROR", "Message must be 1-2000 characters", "body");
  }
  return b;
}

function orderedPair(a: number, b: number): { user_a_id: number; user_b_id: number } {
  return a < b ? { user_a_id: a, user_b_id: b } : { user_a_id: b, user_b_id: a };
}

function mapMessageRow(r: Record<string, unknown>): MessageView {
  return {
    id: r.id as number,
    conversation_id: r.conversation_id as number,
    sender_id: r.sender_id as number,
    body: r.body as string,
    read_at: (r.read_at as string | null) ?? null,
    created_at: r.created_at as string,
    sender: {
      id: (r.author_id as number) ?? (r.sender_id as number),
      username: r.username as string,
      display_name: r.display_name as string,
      bio: r.bio as string | null,
      avatar_url: r.avatar_url as string | null,
      created_at: (r.author_created_at as string) ?? (r.created_at as string),
    },
  };
}

function requireConversationMember(conversationId: number, viewerId: number) {
  const row = getDb().prepare(SQL.conversationById).get({ id: conversationId, viewer: viewerId }) as
    | { id: number; user_a_id: number; user_b_id: number; created_at: string; updated_at: string }
    | undefined;
  if (!row) throw new DbError("NOT_FOUND", "Conversation not found");
  return row;
}

export function listConversations(viewerId: number): { conversations: ConversationView[]; trace: QueryTrace } {
  const params = { viewer: viewerId };
  const rows = getDb().prepare(SQL.conversations).all(params) as Record<string, unknown>[];
  const conversations: ConversationView[] = rows.map((r) => ({
    id: r.conversation_id as number,
    created_at: r.conversation_created_at as string,
    updated_at: r.updated_at as string,
    other_user: {
      id: r.other_id as number,
      username: r.username as string,
      display_name: r.display_name as string,
      bio: r.bio as string | null,
      avatar_url: r.avatar_url as string | null,
      created_at: r.other_created_at as string,
    },
    last_body: (r.last_body as string | null) ?? null,
    last_created_at: (r.last_created_at as string | null) ?? null,
    last_sender_id: (r.last_sender_id as number | null) ?? null,
    unread_count: r.unread_count as number,
  }));
  return {
    conversations,
    trace: {
      label: "DM conversations",
      sql: SQL.conversations,
      params,
      columns: rows[0] ? Object.keys(rows[0]) : [],
      rows,
      note: "1:1 threads for @viewer. Pair stored with user_a_id < user_b_id. Refresh to see new messages (no websocket).",
    },
  };
}

/** Open or create a 1:1 conversation with username. Blocked pairs are rejected. */
export function openConversation(
  viewerId: number,
  username: string,
): { conversation: ConversationView; created: boolean; trace: QueryTrace[] } {
  const target = getUserByUsername(username);
  if (!target) throw new DbError("NOT_FOUND", "User not found");
  if (target.id === viewerId) {
    throw new DbError("VALIDATION_ERROR", "You cannot message yourself", "username");
  }
  if (isBlockedEitherWay(viewerId, target.id)) {
    throw new DbError("FORBIDDEN", "Cannot message while a block exists between these accounts");
  }

  const pair = orderedPair(viewerId, target.id);
  const existing = getDb().prepare(SQL.conversationByPair).get(pair) as
    | { id: number; user_a_id: number; user_b_id: number; created_at: string; updated_at: string }
    | undefined;

  let conversationId: number;
  let created = false;
  const traces: QueryTrace[] = [];

  if (existing) {
    conversationId = existing.id;
    traces.push({
      label: "Find conversation pair",
      sql: SQL.conversationByPair,
      params: pair,
      columns: Object.keys(existing),
      rows: [existing],
      note: "Unique index on (user_a_id, user_b_id) with CHECK user_a_id < user_b_id.",
    });
  } else {
    const info = mapConstraintErrors(
      () => getDb().prepare(SQL.insertConversation).run(pair),
      "User not found",
    );
    conversationId = Number(info.lastInsertRowid);
    created = true;
    traces.push({
      label: "Create conversation",
      sql: SQL.insertConversation,
      params: pair,
      columns: ["user_a_id", "user_b_id", "id", "changes"],
      rows: [{ ...pair, id: conversationId, changes: info.changes }],
      note: "INSERT into conversations; unordered pair normalized so smaller id is user_a_id.",
    });
  }

  const { conversations, trace } = listConversations(viewerId);
  const conversation = conversations.find((c) => c.id === conversationId);
  if (!conversation) {
    // Fresh empty thread may still appear in the list; synthesize if needed.
    const row = getDb().prepare(SQL.conversationById).get({ id: conversationId, viewer: viewerId }) as {
      id: number;
      created_at: string;
      updated_at: string;
    };
    traces.push(trace);
    return {
      conversation: {
        id: row.id,
        created_at: row.created_at,
        updated_at: row.updated_at,
        other_user: {
          id: target.id,
          username: target.username,
          display_name: target.display_name,
          bio: target.bio,
          avatar_url: target.avatar_url,
          created_at: target.created_at,
        },
        last_body: null,
        last_created_at: null,
        last_sender_id: null,
        unread_count: 0,
      },
      created,
      trace: traces,
    };
  }
  traces.push({ ...trace, label: "Conversations after open" });
  return { conversation, created, trace: traces };
}

export function getMessages(
  viewerId: number,
  conversationId: number,
  opts: { limit?: number; cursor?: FeedCursor | null; mark_read?: boolean } = {},
): { messages: MessageView[]; next_cursor: string | null; marked_read: number; trace: QueryTrace[] } {
  requireConversationMember(conversationId, viewerId);
  const limit = clampLimit(opts.limit);
  const params = {
    conversation_id: conversationId,
    limit: limit + 1,
    cursor_created_at: opts.cursor?.created_at ?? null,
    cursor_id: opts.cursor?.id ?? null,
  };
  const rows = getDb().prepare(SQL.messages).all(params) as Record<string, unknown>[];
  const hasMore = rows.length > limit;
  const pageRows = rows.slice(0, limit);
  const messages = pageRows.map(mapMessageRow);
  // Chronological for UI (query is newest-first for keyset).
  messages.reverse();

  let next_cursor: string | null = null;
  if (hasMore && pageRows.length > 0) {
    const oldest = pageRows[pageRows.length - 1]!;
    next_cursor = encodeFeedCursor({
      created_at: oldest.created_at as string,
      id: oldest.id as number,
    });
  }

  const traces: QueryTrace[] = [
    {
      label: "Messages in conversation #" + conversationId,
      sql: SQL.messages,
      params,
      columns: pageRows[0] ? Object.keys(pageRows[0]) : [],
      rows: pageRows,
      note: "Keyset on (created_at, id) DESC then reversed for chronological UI. Refresh to poll — no realtime.",
    },
  ];

  let marked_read = 0;
  if (opts.mark_read !== false) {
    const info = getDb().prepare(SQL.markMessagesRead).run({
      conversation_id: conversationId,
      viewer: viewerId,
    });
    marked_read = info.changes;
    traces.push({
      label: "Mark inbound messages read",
      sql: SQL.markMessagesRead,
      params: { conversation_id: conversationId, viewer: viewerId },
      columns: ["changes"],
      rows: [{ changes: marked_read }],
      note: "Sets read_at on messages from the other participant that were still unread.",
    });
  }

  return { messages, next_cursor, marked_read, trace: traces };
}

export function sendMessage(
  viewerId: number,
  conversationId: number,
  body: string,
): { message: MessageView; trace: QueryTrace[] } {
  const conv = requireConversationMember(conversationId, viewerId);
  const otherId = conv.user_a_id === viewerId ? conv.user_b_id : conv.user_a_id;
  if (isBlockedEitherWay(viewerId, otherId)) {
    throw new DbError("FORBIDDEN", "Cannot message while a block exists between these accounts");
  }
  const text = checkMessageBody(body);
  const insertParams = { conversation_id: conversationId, sender_id: viewerId, body: text };
  const info = mapConstraintErrors(
    () => getDb().prepare(SQL.insertMessage).run(insertParams),
    "Conversation not found",
  );
  const messageId = Number(info.lastInsertRowid);
  getDb().prepare(SQL.touchConversation).run({ id: conversationId });
  insertNotification({
    user_id: otherId,
    actor_id: viewerId,
    type: "message",
    post_id: null,
    comment_id: null,
  });

  const row = getDb().prepare(SQL.messageById).get({ id: messageId }) as Record<string, unknown>;
  return {
    message: mapMessageRow(row),
    trace: [
      {
        label: "Send DM",
        sql: SQL.insertMessage,
        params: insertParams,
        columns: ["conversation_id", "sender_id", "body", "id", "changes"],
        rows: [{ ...insertParams, id: messageId, changes: info.changes }],
        note: "INSERT message + touch conversations.updated_at + message notification for the recipient (refresh inbox; no push).",
      },
      {
        label: "Touch conversation updated_at",
        sql: SQL.touchConversation,
        params: { id: conversationId },
        columns: ["id"],
        rows: [{ id: conversationId }],
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// Moderation: block / mute / report
// ---------------------------------------------------------------------------

function moderationTarget(actorId: number, username: string, verb: string) {
  const target = getUserByUsername(username);
  if (!target) throw new DbError("NOT_FOUND", "User not found");
  if (target.id === actorId) {
    throw new DbError("VALIDATION_ERROR", `You cannot ${verb} yourself`, "username");
  }
  return target;
}

export function blockUser(blockerId: number, username: string) {
  const target = moderationTarget(blockerId, username, "block");
  const params = { blocker_id: blockerId, blocked_id: target.id };
  const info = mapConstraintErrors(() => getDb().prepare(SQL.blockUser).run(params), "User not found");
  const unfollowInfo = getDb().prepare(SQL.unfollowBothWays).run({ a: blockerId, b: target.id });
  return {
    username: target.username,
    is_blocked_by_me: true,
    trace: [
      {
        label: "Block @" + target.username,
        sql: SQL.blockUser,
        params,
        columns: ["blocker_id", "blocked_id", "changes"],
        rows: [{ ...params, changes: info.changes }],
        note:
          info.changes === 0
            ? "ON CONFLICT DO NOTHING: already blocked (idempotent)."
            : "INSERT blocks row. Blocked authors are hidden from feeds; DMs and follows are refused.",
      },
      {
        label: "Remove follows both ways",
        sql: SQL.unfollowBothWays,
        params: { a: blockerId, b: target.id },
        columns: ["changes"],
        rows: [{ changes: unfollowInfo.changes }],
        note: "Blocking clears follow edges in both directions.",
      },
    ] satisfies QueryTrace[],
  };
}

export function unblockUser(blockerId: number, username: string) {
  const target = moderationTarget(blockerId, username, "unblock");
  const params = { blocker_id: blockerId, blocked_id: target.id };
  const info = getDb().prepare(SQL.unblockUser).run(params);
  return {
    username: target.username,
    is_blocked_by_me: false,
    trace: [
      {
        label: "Unblock @" + target.username,
        sql: SQL.unblockUser,
        params,
        columns: ["blocker_id", "blocked_id", "changes"],
        rows: [{ ...params, changes: info.changes }],
        note: info.changes === 0 ? "No matching blocks row (idempotent unblock)." : "DELETE removed the blocks row.",
      },
    ] satisfies QueryTrace[],
  };
}

export function muteUser(muterId: number, username: string) {
  const target = moderationTarget(muterId, username, "mute");
  const params = { muter_id: muterId, muted_id: target.id };
  const info = mapConstraintErrors(() => getDb().prepare(SQL.muteUser).run(params), "User not found");
  return {
    username: target.username,
    is_muted_by_me: true,
    trace: [
      {
        label: "Mute @" + target.username,
        sql: SQL.muteUser,
        params,
        columns: ["muter_id", "muted_id", "changes"],
        rows: [{ ...params, changes: info.changes }],
        note:
          info.changes === 0
            ? "ON CONFLICT DO NOTHING: already muted (idempotent)."
            : "INSERT mutes row. Muted authors are filtered from home/search feeds; profile still visible.",
      },
    ] satisfies QueryTrace[],
  };
}

export function unmuteUser(muterId: number, username: string) {
  const target = moderationTarget(muterId, username, "unmute");
  const params = { muter_id: muterId, muted_id: target.id };
  const info = getDb().prepare(SQL.unmuteUser).run(params);
  return {
    username: target.username,
    is_muted_by_me: false,
    trace: [
      {
        label: "Unmute @" + target.username,
        sql: SQL.unmuteUser,
        params,
        columns: ["muter_id", "muted_id", "changes"],
        rows: [{ ...params, changes: info.changes }],
        note: info.changes === 0 ? "No matching mutes row (idempotent unmute)." : "DELETE removed the mutes row.",
      },
    ] satisfies QueryTrace[],
  };
}

export function reportPost(reporterId: number, postId: number, reason: string) {
  if (typeof reason !== "string") throw new DbError("VALIDATION_ERROR", "Reason must be text", "reason");
  const trimmed = reason.trim();
  if (trimmed.length < 1 || trimmed.length > 500) {
    throw new DbError("VALIDATION_ERROR", "Reason must be 1-500 characters", "reason");
  }
  const author = getDb().prepare(SQL.postAuthor).get({ post_id: postId }) as { author_id: number } | undefined;
  if (!author) throw new DbError("NOT_FOUND", "Post not found");
  if (author.author_id === reporterId) {
    throw new DbError("VALIDATION_ERROR", "You cannot report your own post", "post_id");
  }
  const params = {
    reporter_id: reporterId,
    reported_user_id: author.author_id,
    post_id: postId,
    comment_id: null as number | null,
    reason: trimmed,
  };
  const info = mapConstraintErrors(() => getDb().prepare(SQL.insertReport).run(params), "Post not found");
  const id = Number(info.lastInsertRowid);
  const row = getDb()
    .prepare(
      "SELECT id, reporter_id, reported_user_id, post_id, comment_id, reason, created_at FROM reports WHERE id = @id",
    )
    .get({ id }) as ReportView;
  return {
    report: row,
    trace: [
      {
        label: "Report post #" + postId,
        sql: SQL.insertReport,
        params,
        columns: ["id", "reporter_id", "reported_user_id", "post_id", "reason", "changes"],
        rows: [{ id, ...params, changes: info.changes }],
        note: "INSERT into reports. Educational demo — no admin queue or auto-takedown in this local beta.",
      },
    ] satisfies QueryTrace[],
  };
}
