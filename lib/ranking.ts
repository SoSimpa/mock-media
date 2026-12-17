/**
 * Ranked For You scoring helpers — pure functions for unit tests + SQL param binding.
 */
import {
  DEFAULT_RANKING_WEIGHTS,
  type RankingWeights,
  type RankComponentKey,
} from "./ranking-config";

export interface EngagementInputs {
  likes: number;
  reposts: number;
  replies: number;
  views: number;
  total_dwell_ms: number;
}

export interface RankBreakdown {
  total: number;
  engagement: number;
  following: number;
  affinity: number;
  freshness: number;
  seen_penalty: number;
  exploration: number;
  components: { key: RankComponentKey; label: string; value: number }[];
  reasons: string[];
}

function log1p(n: number): number {
  return Math.log1p(Math.max(0, n));
}

/** Engagement subscore used by SQL and unit tests (same formula). */
export function engagementScore(e: EngagementInputs, w: RankingWeights = DEFAULT_RANKING_WEIGHTS): number {
  return (
    w.like * log1p(e.likes) +
    w.repost * log1p(e.reposts) +
    w.reply * log1p(e.replies) +
    w.view * log1p(e.views) +
    w.dwell * log1p(e.total_dwell_ms / 1000)
  );
}

export function hoursSince(isoCreatedAt: string, nowMs = Date.now()): number {
  const t = Date.parse(isoCreatedAt);
  if (!Number.isFinite(t)) return 0;
  return Math.max(0, (nowMs - t) / 3_600_000);
}

/**
 * Full score for one candidate. Matches the intent of the ranked SQL expression
 * (tests assert ordering; SQL is the source of truth for the live feed).
 */
export function scorePost(input: {
  engagement: EngagementInputs;
  isFollowing: boolean;
  affinity: number;
  createdAt: string;
  seen: boolean;
  isOwn: boolean;
  explorationBonus?: number;
  weights?: RankingWeights;
  nowMs?: number;
}): RankBreakdown {
  const w = input.weights ?? DEFAULT_RANKING_WEIGHTS;
  const eng = engagementScore(input.engagement, w);
  const following = input.isFollowing ? w.following : 0;
  const affinity = Math.max(0, input.affinity) * w.affinity;
  const ageH = hoursSince(input.createdAt, input.nowMs);
  const freshness = -w.timeDecayPerHour * ageH;
  const seen_penalty = input.seen ? -w.seenPenalty : 0;
  const own = input.isOwn ? -w.ownPenalty : 0;
  const exploration = input.explorationBonus ?? 0;
  const total = eng + following + affinity + freshness + seen_penalty + own + exploration;

  const reasons: string[] = [];
  if (input.isFollowing) reasons.push("You follow @" + "author");
  if (input.affinity > 0) reasons.push("Matches your hashtag interests");
  if (eng > 0) reasons.push("Engagement signal from likes/reposts/replies/views/dwell");
  if (exploration > 0) reasons.push("Exploration — surfacing something outside your usual graph");
  if (input.seen) reasons.push("You already viewed this (downranked)");
  if (!reasons.length) reasons.push("Fresh discovery candidate");

  const components: RankBreakdown["components"] = [
    { key: "engagement", label: "Engagement", value: round4(eng) },
    { key: "following", label: "Following boost", value: round4(following) },
    { key: "affinity", label: "Hashtag affinity", value: round4(affinity) },
    { key: "freshness", label: "Time decay", value: round4(freshness) },
  ];
  if (seen_penalty !== 0) {
    components.push({ key: "seen", label: "Seen penalty", value: round4(seen_penalty) });
  }
  if (exploration !== 0) {
    components.push({ key: "exploration", label: "Exploration", value: round4(exploration) });
  }

  return {
    total: round4(total),
    engagement: round4(eng),
    following: round4(following),
    affinity: round4(affinity),
    freshness: round4(freshness),
    seen_penalty: round4(seen_penalty),
    exploration: round4(exploration),
    components,
    reasons,
  };
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/** Compare two scored posts: higher score first, then newer, then higher id. */
export function compareRanked(
  a: { score: number; created_at: string; id: number },
  b: { score: number; created_at: string; id: number },
): number {
  if (b.score !== a.score) return b.score - a.score;
  if (a.created_at !== b.created_at) return a.created_at < b.created_at ? 1 : -1;
  return b.id - a.id;
}

/**
 * Author diversity: keep at most maxPerAuthor posts from each author while
 * walking a score-sorted list (first wins).
 */
export function applyAuthorDiversity<T extends { author_id: number }>(
  items: T[],
  maxPerAuthor: number,
): T[] {
  const counts = new Map<number, number>();
  const out: T[] = [];
  for (const item of items) {
    const n = counts.get(item.author_id) ?? 0;
    if (n >= maxPerAuthor) continue;
    counts.set(item.author_id, n + 1);
    out.push(item);
  }
  return out;
}

/**
 * Interleave exploration candidates into the top of the list.
 * explorationRate is the fraction of slots (rounded) filled from the tail pool.
 */
export function injectExploration<T>(ranked: T[], rate: number): T[] {
  if (ranked.length < 4 || rate <= 0) return ranked;
  const slots = Math.max(1, Math.floor(ranked.length * rate));
  const head = ranked.slice(0, ranked.length - slots);
  const tail = ranked.slice(ranked.length - slots);
  const out: T[] = [];
  let ti = 0;
  for (let i = 0; i < head.length; i++) {
    out.push(head[i]!);
    // Place an exploration item every ~ceil(head/slots) positions
    if (ti < tail.length && (i + 1) % Math.max(1, Math.floor(head.length / slots)) === 0) {
      out.push(tail[ti++]!);
    }
  }
  while (ti < tail.length) out.push(tail[ti++]!);
  return out;
}
