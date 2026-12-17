/**
 * Configurable weights for the ranked For You feed.
 * Tunable without rewriting SQL — bound as named params into the scoring expression.
 */

export interface RankingWeights {
  /** log1p(likes) */
  like: number;
  /** log1p(reposts) */
  repost: number;
  /** log1p(replies / comments) */
  reply: number;
  /** log1p(views) from post_stats_lifetime */
  view: number;
  /** log1p(total_dwell_ms / 1000) */
  dwell: number;
  /** Additive boost when author is followed */
  following: number;
  /** Multiplier on max user_interest.score for the post's hashtags */
  affinity: number;
  /** Subtracted per hour since post created_at (time decay) */
  timeDecayPerHour: number;
  /** Soft penalty when the viewer already has a view_event on the post */
  seenPenalty: number;
  /** Soft penalty for the viewer's own posts (usually excluded entirely) */
  ownPenalty: number;
  /** Fraction of page slots reserved for exploration (lower-score / cold posts) */
  explorationRate: number;
  /** Max posts from one author in a single ranked snapshot page window */
  maxPerAuthor: number;
  /** Candidate pool size before diversity / exploration */
  candidateLimit: number;
  /** Snapshot TTL in seconds (stable paging) */
  snapshotTtlSec: number;
  /** Hours for cold-start trending window */
  coldStartWindowHours: number;
}

export const DEFAULT_RANKING_WEIGHTS: RankingWeights = {
  like: 3.0,
  repost: 4.0,
  reply: 2.5,
  view: 0.8,
  dwell: 1.2,
  following: 5.0,
  affinity: 6.0,
  timeDecayPerHour: 0.15,
  seenPenalty: 8.0,
  ownPenalty: 100.0,
  explorationRate: 0.15,
  maxPerAuthor: 2,
  candidateLimit: 200,
  snapshotTtlSec: 600,
  coldStartWindowHours: 168,
};

/** Human-readable labels for "Why am I seeing this?" breakdowns. */
export const RANK_COMPONENT_LABELS = {
  engagement: "Engagement (likes, reposts, replies, views, dwell)",
  following: "You follow the author",
  affinity: "Hashtag interest match",
  freshness: "Recency (time decay)",
  exploration: "Exploration slot",
  cold_start: "Cold start → trending",
  seen: "Already seen (downranked)",
} as const;

export type RankComponentKey = keyof typeof RANK_COMPONENT_LABELS;
