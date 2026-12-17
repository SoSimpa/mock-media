/**
 * Ranked For You feed: pull engagement + affinity features in SQL, score in TS
 * (same formula as unit tests), apply diversity + exploration, freeze a snapshot
 * for stable paging by (snapshot_id, position).
 */
import type Database from "better-sqlite3";
import {
  applyAuthorDiversity,
  injectExploration,
  scorePost,
  compareRanked,
  type RankBreakdown,
} from "./ranking";
import { DEFAULT_RANKING_WEIGHTS, RANK_COMPONENT_LABELS, type RankingWeights } from "./ranking-config";

type DB = Database.Database;

export interface RankedCandidate {
  post_id: number;
  author_id: number;
  created_at: string;
  likes: number;
  reposts: number;
  replies: number;
  views: number;
  total_dwell_ms: number;
  is_following: number;
  affinity_raw: number;
  seen: number;
}

/**
 * Feature-extraction SQL for personalized ranking.
 * Scoring (weights, log1p, time decay) happens in TypeScript — see scorePost().
 */
export const RANKED_FEATURES_SQL = [
  "SELECT",
  "  p.id AS post_id,",
  "  p.author_id,",
  "  p.created_at,",
  "  COALESCE(s.likes, (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id), 0) AS likes,",
  "  COALESCE(s.reposts, (SELECT COUNT(*) FROM reposts r WHERE r.post_id = p.id), 0) AS reposts,",
  "  COALESCE(s.replies, (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id), 0) AS replies,",
  "  COALESCE(s.views, 0) AS views,",
  "  COALESCE(s.total_dwell_ms, 0) AS total_dwell_ms,",
  "  EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = @viewer AND f.followee_id = p.author_id) AS is_following,",
  "  COALESCE((",
  "    SELECT MAX(ui.score) FROM post_hashtags ph",
  "    JOIN user_interest ui ON ui.hashtag_id = ph.hashtag_id AND ui.user_id = @viewer",
  "    WHERE ph.post_id = p.id",
  "  ), 0) AS affinity_raw,",
  "  EXISTS (",
  "    SELECT 1 FROM view_events ve WHERE ve.post_id = p.id AND ve.viewer_id = @viewer",
  "  ) AS seen",
  "FROM posts p",
  "LEFT JOIN post_stats_lifetime s ON s.post_id = p.id",
  "WHERE p.author_id <> @viewer",
  "  AND p.author_id NOT IN (",
  "    SELECT blocked_id FROM blocks WHERE blocker_id = @viewer",
  "    UNION SELECT blocker_id FROM blocks WHERE blocked_id = @viewer",
  "  )",
  "  AND p.author_id NOT IN (SELECT muted_id FROM mutes WHERE muter_id = @viewer)",
  "ORDER BY p.created_at DESC, p.id DESC",
  "LIMIT @candidate_limit",
].join("\n");

/** Cold-start / logged-out: recent posts with engagement features (no personalization). */
export const TRENDING_FEATURES_SQL = [
  "SELECT",
  "  p.id AS post_id,",
  "  p.author_id,",
  "  p.created_at,",
  "  COALESCE(s.likes, (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id), 0) AS likes,",
  "  COALESCE(s.reposts, (SELECT COUNT(*) FROM reposts r WHERE r.post_id = p.id), 0) AS reposts,",
  "  COALESCE(s.replies, (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id), 0) AS replies,",
  "  COALESCE(s.views, 0) AS views,",
  "  COALESCE(s.total_dwell_ms, 0) AS total_dwell_ms,",
  "  0 AS is_following,",
  "  0 AS affinity_raw,",
  "  0 AS seen",
  "FROM posts p",
  "LEFT JOIN post_stats_lifetime s ON s.post_id = p.id",
  "WHERE julianday(p.created_at) >= julianday('now') - (@cold_hours / 24.0)",
  "ORDER BY p.created_at DESC, p.id DESC",
  "LIMIT @candidate_limit",
].join("\n");

/**
 * Conceptual ranking expression shown in Under the Hood (weights as named params).
 * The live path scores in TypeScript with the same formula for testability.
 */
export const RANKING_SCORE_SQL_DOC = [
  "-- Ranked For You score (conceptual; applied in TS via scorePost / DEFAULT_RANKING_WEIGHTS)",
  "SELECT post_id,",
  "  @w_like * LN(1 + likes)",
  "  + @w_repost * LN(1 + reposts)",
  "  + @w_reply * LN(1 + replies)",
  "  + @w_view * LN(1 + views)",
  "  + @w_dwell * LN(1 + total_dwell_ms / 1000.0)",
  "  + CASE WHEN is_following THEN @w_following ELSE 0 END",
  "  + @w_affinity * affinity_raw",
  "  - @w_decay * hours_since_created",
  "  - CASE WHEN seen THEN @w_seen ELSE 0 END",
  "  AS score",
  "FROM ranked_features",
  "ORDER BY score DESC, created_at DESC, post_id DESC",
].join("\n");

export interface RankedSnapshotCursor {
  snapshot_id: number;
  position: number;
}

export function encodeRankedCursor(c: RankedSnapshotCursor): string {
  return Buffer.from(`r|${c.snapshot_id}|${c.position}`, "utf8").toString("base64url");
}

export function decodeRankedCursor(cursor: string): RankedSnapshotCursor | null {
  if (!/^[A-Za-z0-9_-]{1,160}$/.test(cursor)) return null;
  const text = Buffer.from(cursor, "base64url").toString("utf8");
  const m = /^r\|(\d+)\|(\d+)$/.exec(text);
  if (!m) return null;
  return { snapshot_id: Number(m[1]), position: Number(m[2]) };
}

function isColdStart(db: DB, viewerId: number): boolean {
  const follows = (
    db.prepare("SELECT COUNT(*) AS n FROM follows WHERE follower_id = ?").get(viewerId) as { n: number }
  ).n;
  const interests = (
    db.prepare("SELECT COUNT(*) AS n FROM user_interest WHERE user_id = ?").get(viewerId) as {
      n: number;
    }
  ).n;
  return follows === 0 && interests === 0;
}

type Scored = RankedCandidate & { score: number; breakdown: RankBreakdown };

function scoreCandidates(
  rows: RankedCandidate[],
  weights: RankingWeights,
  coldStart: boolean,
): Scored[] {
  const scored: Scored[] = rows.map((c) => {
    const breakdown = scorePost({
      engagement: {
        likes: c.likes,
        reposts: c.reposts,
        replies: c.replies,
        views: c.views,
        total_dwell_ms: c.total_dwell_ms,
      },
      isFollowing: Boolean(c.is_following),
      affinity: c.affinity_raw,
      createdAt: c.created_at,
      seen: Boolean(c.seen),
      isOwn: false,
      weights,
    });
    if (coldStart) {
      breakdown.reasons = [
        "Cold start — ranking by recent trending engagement",
        ...breakdown.reasons.filter((r) => !r.startsWith("You follow")),
      ];
      breakdown.components.push({
        key: "cold_start",
        label: RANK_COMPONENT_LABELS.cold_start,
        value: 0,
      });
    }
    // Fix generic "You follow @author" reason with concrete signal
    breakdown.reasons = breakdown.reasons.map((r) =>
      r === "You follow @author" ? "You follow the author" : r,
    );
    return { ...c, score: breakdown.total, breakdown };
  });
  scored.sort((a, b) =>
    compareRanked(
      { score: a.score, created_at: a.created_at, id: a.post_id },
      { score: b.score, created_at: b.created_at, id: b.post_id },
    ),
  );
  return scored;
}

export function createRankedSnapshot(
  db: DB,
  viewerId: number | null,
  weights: RankingWeights = DEFAULT_RANKING_WEIGHTS,
): {
  snapshot_id: number;
  count: number;
  cold_start: boolean;
  sql: string;
  params: Record<string, unknown>;
} {
  const cold_start = viewerId == null || isColdStart(db, viewerId);
  const sql = cold_start || viewerId == null ? TRENDING_FEATURES_SQL : RANKED_FEATURES_SQL;
  const params: Record<string, unknown> = {
    viewer: viewerId,
    candidate_limit: weights.candidateLimit,
    cold_hours: weights.coldStartWindowHours,
    w_like: weights.like,
    w_repost: weights.repost,
    w_reply: weights.reply,
    w_view: weights.view,
    w_dwell: weights.dwell,
    w_following: weights.following,
    w_affinity: weights.affinity,
    w_decay: weights.timeDecayPerHour,
    w_seen: weights.seenPenalty,
  };

  const rows = db.prepare(sql).all(params) as RankedCandidate[];
  let scored = scoreCandidates(rows, weights, cold_start);
  scored = applyAuthorDiversity(scored, weights.maxPerAuthor);

  const beforeExplore = scored.map((s) => s.post_id);
  scored = injectExploration(scored, weights.explorationRate);
  const headCutoff = Math.max(
    0,
    beforeExplore.length - Math.max(1, Math.floor(beforeExplore.length * weights.explorationRate)),
  );
  const headSet = new Set(beforeExplore.slice(0, headCutoff));
  for (const c of scored) {
    if (weights.explorationRate > 0 && !headSet.has(c.post_id)) {
      c.breakdown.exploration = 1;
      c.breakdown.total = Math.round((c.breakdown.total + 1) * 10000) / 10000;
      c.breakdown.components = [
        ...c.breakdown.components.filter((x) => x.key !== "exploration"),
        { key: "exploration", label: RANK_COMPONENT_LABELS.exploration, value: 1 },
      ];
      if (!c.breakdown.reasons.some((r) => r.startsWith("Exploration"))) {
        c.breakdown.reasons.push("Exploration slot — outside your usual ranking top");
      }
      c.score = c.breakdown.total;
    }
  }

  const expiresAt = new Date(Date.now() + weights.snapshotTtlSec * 1000).toISOString();
  const insertSnap = db.prepare(
    "INSERT INTO ranked_feed_snapshots (viewer_id, expires_at) VALUES (@viewer_id, @expires_at)",
  );
  const insertItem = db.prepare(
    [
      "INSERT INTO ranked_feed_items",
      "(snapshot_id, position, post_id, score, engagement, following, affinity, freshness, seen_penalty, exploration, reasons_json)",
      "VALUES (@snapshot_id, @position, @post_id, @score, @engagement, @following, @affinity, @freshness, @seen_penalty, @exploration, @reasons_json)",
    ].join(" "),
  );

  let snapshot_id = 0;
  const tx = db.transaction(() => {
    const info = insertSnap.run({ viewer_id: viewerId, expires_at: expiresAt });
    snapshot_id = Number(info.lastInsertRowid);
    scored.forEach((c, position) => {
      insertItem.run({
        snapshot_id,
        position,
        post_id: c.post_id,
        score: c.breakdown.total,
        engagement: c.breakdown.engagement,
        following: c.breakdown.following,
        affinity: c.breakdown.affinity,
        freshness: c.breakdown.freshness,
        seen_penalty: c.breakdown.seen_penalty,
        exploration: c.breakdown.exploration,
        reasons_json: JSON.stringify(c.breakdown.reasons),
      });
    });
  });
  tx();

  return { snapshot_id, count: scored.length, cold_start, sql, params };
}

export interface RankedFeedItemRow {
  position: number;
  post_id: number;
  score: number;
  engagement: number;
  following: number;
  affinity: number;
  freshness: number;
  seen_penalty: number;
  exploration: number;
  reasons_json: string;
}

export function readSnapshotPage(
  db: DB,
  snapshotId: number,
  afterPosition: number,
  limit: number,
): { items: RankedFeedItemRow[]; expired: boolean; viewer_id: number | null } | null {
  const snap = db
    .prepare("SELECT id, viewer_id, expires_at FROM ranked_feed_snapshots WHERE id = ?")
    .get(snapshotId) as { id: number; viewer_id: number | null; expires_at: string } | undefined;
  if (!snap) return null;
  const expired = Date.parse(snap.expires_at) < Date.now();
  const items = db
    .prepare(
      [
        "SELECT position, post_id, score, engagement, following, affinity, freshness, seen_penalty, exploration, reasons_json",
        "FROM ranked_feed_items",
        "WHERE snapshot_id = @snapshot_id AND position > @after",
        "ORDER BY position ASC",
        "LIMIT @limit",
      ].join(" "),
    )
    .all({ snapshot_id: snapshotId, after: afterPosition, limit }) as RankedFeedItemRow[];
  return { items, expired, viewer_id: snap.viewer_id };
}

export function parseReasons(json: string): string[] {
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

export function itemToWhy(item: RankedFeedItemRow): RankExplanation {
  return {
    score: item.score,
    engagement: item.engagement,
    following: item.following,
    affinity: item.affinity,
    freshness: item.freshness,
    seen_penalty: item.seen_penalty,
    exploration: item.exploration,
    reasons: parseReasons(item.reasons_json),
  };
}

export interface RankExplanation {
  score: number;
  engagement: number;
  following: number;
  affinity: number;
  freshness: number;
  seen_penalty: number;
  exploration: number;
  reasons: string[];
}
