/**
 * lib/insights.ts — engagement metrics from SQLite (OLTP) for /insights.
 * Queries are exported for Under the Hood. Warehouse is optional offline OLAP.
 */
import { getDb, type QueryTrace } from "./db";
import { getPipelineHealth, type PipelineHealth } from "./pipeline-runs";

export interface ActiveUsersPoint {
  day: string;
  dau: number;
}

export interface StickinessRow {
  day: string;
  dau: number;
  wau: number;
  mau: number;
  stickiness_dau_mau: number | null;
}

export interface RetentionCell {
  cohort_week: string;
  week_offset: number;
  cohort_size: number;
  active_users: number;
  retention_rate: number;
}

export interface FunnelStep {
  step: string;
  users: number;
  conversion_from_prev: number | null;
}

/** Distinct actors per day from posts/likes/comments/follows/views (logged-in). */
const SQL_DAU_SERIES = [
  "WITH activity AS (",
  "  SELECT substr(created_at,1,10) AS day, author_id AS user_id FROM posts",
  "  UNION ALL SELECT substr(created_at,1,10), user_id FROM likes",
  "  UNION ALL SELECT substr(created_at,1,10), author_id FROM comments",
  "  UNION ALL SELECT substr(created_at,1,10), follower_id FROM follows",
  "  UNION ALL SELECT substr(started_at,1,10), viewer_id FROM view_events WHERE viewer_id IS NOT NULL",
  ")",
  "SELECT day, COUNT(DISTINCT user_id) AS dau",
  "FROM activity",
  "WHERE day >= date('now', @lookback)",
  "GROUP BY day",
  "ORDER BY day",
].join("\n");

const SQL_STICKINESS = [
  "WITH activity AS (",
  "  SELECT substr(created_at,1,10) AS day, author_id AS user_id FROM posts",
  "  UNION ALL SELECT substr(created_at,1,10), user_id FROM likes",
  "  UNION ALL SELECT substr(created_at,1,10), author_id FROM comments",
  "  UNION ALL SELECT substr(created_at,1,10), follower_id FROM follows",
  "  UNION ALL SELECT substr(started_at,1,10), viewer_id FROM view_events WHERE viewer_id IS NOT NULL",
  "),",
  "days AS (SELECT DISTINCT day FROM activity WHERE day >= date('now', @lookback))",
  "SELECT d.day,",
  "  (SELECT COUNT(DISTINCT user_id) FROM activity a WHERE a.day = d.day) AS dau,",
  "  (SELECT COUNT(DISTINCT user_id) FROM activity a",
  "    WHERE a.day BETWEEN date(d.day, '-6 day') AND d.day) AS wau,",
  "  (SELECT COUNT(DISTINCT user_id) FROM activity a",
  "    WHERE a.day BETWEEN date(d.day, '-27 day') AND d.day) AS mau",
  "FROM days d",
  "ORDER BY d.day",
].join("\n");

const SQL_RETENTION = [
  "WITH signups AS (",
  "  SELECT id AS user_id,",
  "    date(created_at, 'weekday 0', '-6 day') AS cohort_week",
  "  FROM users",
  "),",
  "activity AS (",
  "  SELECT author_id AS user_id, substr(created_at,1,10) AS day FROM posts",
  "  UNION ALL SELECT user_id, substr(created_at,1,10) FROM likes",
  "  UNION ALL SELECT author_id, substr(created_at,1,10) FROM comments",
  "  UNION ALL SELECT follower_id, substr(created_at,1,10) FROM follows",
  "  UNION ALL SELECT viewer_id, substr(started_at,1,10) FROM view_events WHERE viewer_id IS NOT NULL",
  "),",
  "cohort_sizes AS (",
  "  SELECT cohort_week, COUNT(*) AS cohort_size FROM signups GROUP BY cohort_week",
  "),",
  "active AS (",
  "  SELECT s.cohort_week, s.user_id,",
  "    CAST((julianday(a.day) - julianday(s.cohort_week)) / 7 AS INTEGER) AS week_offset",
  "  FROM signups s",
  "  JOIN activity a ON a.user_id = s.user_id",
  "  WHERE a.day >= s.cohort_week",
  ")",
  "SELECT c.cohort_week, a.week_offset, c.cohort_size,",
  "  COUNT(DISTINCT a.user_id) AS active_users,",
  "  ROUND(1.0 * COUNT(DISTINCT a.user_id) / c.cohort_size, 4) AS retention_rate",
  "FROM active a",
  "JOIN cohort_sizes c ON c.cohort_week = a.cohort_week",
  "WHERE a.week_offset BETWEEN 0 AND @max_weeks",
  "GROUP BY c.cohort_week, a.week_offset, c.cohort_size",
  "ORDER BY c.cohort_week, a.week_offset",
].join("\n");

const SQL_FUNNEL = [
  "WITH signed_up AS (SELECT id AS user_id FROM users),",
  "first_post AS (",
  "  SELECT author_id AS user_id, MIN(created_at) AS at FROM posts GROUP BY author_id",
  "),",
  "first_like_received AS (",
  "  SELECT p.author_id AS user_id, MIN(l.created_at) AS at",
  "  FROM likes l JOIN posts p ON p.id = l.post_id",
  "  WHERE l.user_id <> p.author_id",
  "  GROUP BY p.author_id",
  "),",
  "first_follower AS (",
  "  SELECT followee_id AS user_id, MIN(created_at) AS at FROM follows GROUP BY followee_id",
  ")",
  "SELECT 'signup' AS step, COUNT(*) AS users FROM signed_up",
  "UNION ALL",
  "SELECT 'first_post', COUNT(*) FROM first_post",
  "UNION ALL",
  "SELECT 'first_like_received', COUNT(*) FROM first_like_received",
  "UNION ALL",
  "SELECT 'first_follower', COUNT(*) FROM first_follower",
].join("\n");

export function getInsights(opts: { lookbackDays?: number; maxWeeks?: number } = {}): {
  dau_series: ActiveUsersPoint[];
  stickiness: StickinessRow[];
  retention: RetentionCell[];
  funnel: FunnelStep[];
  pipeline_health: PipelineHealth;
  trace: QueryTrace[];
} {
  const lookbackDays = Math.max(7, Math.min(90, opts.lookbackDays ?? 28));
  const maxWeeks = Math.max(1, Math.min(12, opts.maxWeeks ?? 8));
  const lookback = `-${lookbackDays} day`;
  const db = getDb();

  const dauParams = { lookback };
  const dau_series = db.prepare(SQL_DAU_SERIES).all(dauParams) as ActiveUsersPoint[];

  const stickRaw = db.prepare(SQL_STICKINESS).all(dauParams) as {
    day: string;
    dau: number;
    wau: number;
    mau: number;
  }[];
  const stickiness: StickinessRow[] = stickRaw.map((r) => ({
    ...r,
    stickiness_dau_mau: r.mau > 0 ? r.dau / r.mau : null,
  }));

  const retention = db.prepare(SQL_RETENTION).all({ max_weeks: maxWeeks }) as RetentionCell[];

  const funnelRaw = db.prepare(SQL_FUNNEL).all() as { step: string; users: number }[];
  const funnel: FunnelStep[] = funnelRaw.map((row, i) => ({
    step: row.step,
    users: row.users,
    conversion_from_prev:
      i === 0 || funnelRaw[i - 1]!.users === 0 ? null : row.users / funnelRaw[i - 1]!.users,
  }));

  const { health: pipeline_health, trace: pipelineTrace } = getPipelineHealth({ limit: 25 });

  const trace: QueryTrace[] = [
    {
      label: "DAU series",
      sql: SQL_DAU_SERIES,
      params: dauParams,
      columns: dau_series[0] ? Object.keys(dau_series[0]) : ["day", "dau"],
      rows: dau_series as unknown as Record<string, unknown>[],
      note: "Distinct users with posts/likes/comments/follows/logged-in views per day.",
    },
    {
      label: "DAU / WAU / MAU stickiness",
      sql: SQL_STICKINESS,
      params: dauParams,
      columns: ["day", "dau", "wau", "mau", "stickiness_dau_mau"],
      rows: stickiness as unknown as Record<string, unknown>[],
      note: "Stickiness = DAU/MAU for each day. WAU = distinct users in trailing 7 days; MAU trailing 28.",
    },
    {
      label: "Weekly signup retention",
      sql: SQL_RETENTION,
      params: { max_weeks: maxWeeks },
      columns: retention[0]
        ? Object.keys(retention[0])
        : ["cohort_week", "week_offset", "cohort_size", "active_users", "retention_rate"],
      rows: retention as unknown as Record<string, unknown>[],
      note: "Cohort = signup week (Mon-start). Cell = share of cohort active in week_offset.",
    },
    {
      label: "Activation funnel",
      sql: SQL_FUNNEL,
      params: {},
      columns: ["step", "users", "conversion_from_prev"],
      rows: funnel as unknown as Record<string, unknown>[],
      note: "signup → first_post → first_like_received → first_follower (unique users).",
    },
    ...pipelineTrace,
  ];

  return { dau_series, stickiness, retention, funnel, pipeline_health, trace };
}
