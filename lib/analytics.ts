/**
 * lib/analytics.ts — post view event validation, ingestion, and author stats.
 * Owner: Database Manager. SERVER ONLY.
 *
 * Pipeline: client IntersectionObserver → POST /api/analytics/events (raw
 * view_events) → npm run etl:views (post_stats_daily / post_stats_lifetime).
 * Authors see aggregates only — never a who-viewed list.
 */
import { randomBytes } from "node:crypto";
import { getDb, postExists, type QueryTrace } from "./db";
import { DbError } from "./db";

export const DWELL_CAP_MS = 300_000; // 5 minutes
export const MAX_EVENTS_PER_BATCH = 50;
export const ANALYTICS_RATE = { limit: 120, windowMs: 60_000 } as const;
export const VIEWS_PIPELINE = "views";

/** Current POST /api/analytics/events JSON contract version. */
export const EVENTS_SCHEMA_VERSION = 1 as const;
export const SUPPORTED_EVENTS_SCHEMA_VERSIONS = new Set<number>([EVENTS_SCHEMA_VERSION]);

export type ViewSurface = "feed" | "profile" | "post";

export interface ViewEventInput {
  event_id: string;
  post_id: number;
  session_id: string;
  surface: ViewSurface;
  started_at: string;
  dwell_ms: number;
}

export interface EventReject {
  reason: string;
  index: number | null;
  event: unknown;
}

export interface ValidatedEventBatch {
  schema_version: number;
  events: ViewEventInput[];
  rejects: EventReject[];
  batch_id: string;
}

export interface PostStatsRow {
  post_id: number;
  views: number;
  unique_viewers: number;
  total_dwell_ms: number;
  avg_dwell_ms: number;
  p50_dwell_ms: number | null;
  p90_dwell_ms: number | null;
  updated_at: string;
}

export interface PostStatsDailyRow extends PostStatsRow {
  day: string;
}

export interface AuthorDashboardRow {
  post_id: number;
  body: string;
  created_at: string;
  views: number;
  unique_viewers: number;
  avg_dwell_ms: number;
  total_dwell_ms: number;
}

const SURFACES = new Set<ViewSurface>(["feed", "profile", "post"]);
const ISO_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;

export const ANALYTICS_SQL = {
  insertEvent: [
    "INSERT OR IGNORE INTO view_events",
    "(event_id, post_id, viewer_id, session_id, surface, started_at, dwell_ms)",
    "VALUES (@event_id, @post_id, @viewer_id, @session_id, @surface, @started_at, @dwell_ms)",
  ].join(" "),

  lifetimeByPost: [
    "SELECT post_id, views, unique_viewers, total_dwell_ms, avg_dwell_ms,",
    "  p50_dwell_ms, p90_dwell_ms, updated_at",
    "FROM post_stats_lifetime WHERE post_id = @post_id",
  ].join("\n"),

  dailyByPost: [
    "SELECT post_id, day, views, unique_viewers, total_dwell_ms, avg_dwell_ms,",
    "  p50_dwell_ms, p90_dwell_ms, updated_at",
    "FROM post_stats_daily",
    "WHERE post_id = @post_id",
    "ORDER BY day DESC",
    "LIMIT @limit",
  ].join("\n"),

  authorTopByViews: [
    "SELECT p.id AS post_id, p.body, p.created_at,",
    "  COALESCE(s.views, 0) AS views,",
    "  COALESCE(s.unique_viewers, 0) AS unique_viewers,",
    "  COALESCE(s.avg_dwell_ms, 0) AS avg_dwell_ms,",
    "  COALESCE(s.total_dwell_ms, 0) AS total_dwell_ms",
    "FROM posts p",
    "LEFT JOIN post_stats_lifetime s ON s.post_id = p.id",
    "WHERE p.author_id = @author_id",
    "ORDER BY views DESC, p.created_at DESC, p.id DESC",
    "LIMIT @limit",
  ].join("\n"),

  authorTopByAvgDwell: [
    "SELECT p.id AS post_id, p.body, p.created_at,",
    "  COALESCE(s.views, 0) AS views,",
    "  COALESCE(s.unique_viewers, 0) AS unique_viewers,",
    "  COALESCE(s.avg_dwell_ms, 0) AS avg_dwell_ms,",
    "  COALESCE(s.total_dwell_ms, 0) AS total_dwell_ms",
    "FROM posts p",
    "LEFT JOIN post_stats_lifetime s ON s.post_id = p.id",
    "WHERE p.author_id = @author_id AND COALESCE(s.views, 0) > 0",
    "ORDER BY avg_dwell_ms DESC, views DESC, p.id DESC",
    "LIMIT @limit",
  ].join("\n"),

  postAuthor: "SELECT author_id FROM posts WHERE id = @post_id",

  viewCountLifetime:
    "SELECT COALESCE((SELECT views FROM post_stats_lifetime WHERE post_id = p.id), 0)",
} as const;

function newBatchId(): string {
  return "b_" + randomBytes(12).toString("hex");
}

/** Validate one client event; throws DbError on bad shape. */
export function validateViewEvent(raw: unknown, index: number): ViewEventInput {
  const field = (name: string) => `events[${index}].${name}`;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new DbError("VALIDATION_ERROR", "Each event must be an object", field(""));
  }
  const e = raw as Record<string, unknown>;

  if (typeof e.event_id !== "string" || !ID_RE.test(e.event_id)) {
    throw new DbError("VALIDATION_ERROR", "event_id must be 8-64 [A-Za-z0-9_-]", field("event_id"));
  }
  if (typeof e.session_id !== "string" || !ID_RE.test(e.session_id)) {
    throw new DbError("VALIDATION_ERROR", "session_id must be 8-64 [A-Za-z0-9_-]", field("session_id"));
  }
  if (typeof e.surface !== "string" || !SURFACES.has(e.surface as ViewSurface)) {
    throw new DbError("VALIDATION_ERROR", "surface must be feed|profile|post", field("surface"));
  }
  if (typeof e.post_id !== "number" || !Number.isSafeInteger(e.post_id) || e.post_id < 1) {
    throw new DbError("VALIDATION_ERROR", "post_id must be a positive integer", field("post_id"));
  }
  if (typeof e.started_at !== "string" || !ISO_TS.test(e.started_at) || Number.isNaN(Date.parse(e.started_at))) {
    throw new DbError("VALIDATION_ERROR", "started_at must be ISO-8601 UTC", field("started_at"));
  }
  if (typeof e.dwell_ms !== "number" || !Number.isFinite(e.dwell_ms) || !Number.isInteger(e.dwell_ms)) {
    throw new DbError("VALIDATION_ERROR", "dwell_ms must be an integer", field("dwell_ms"));
  }
  if (e.dwell_ms < 0 || e.dwell_ms > DWELL_CAP_MS) {
    throw new DbError(
      "VALIDATION_ERROR",
      `dwell_ms must be 0-${DWELL_CAP_MS}`,
      field("dwell_ms"),
    );
  }

  // Reject unknown keys that look like identity spoofing.
  if ("viewer_id" in e || "user_id" in e) {
    throw new DbError("VALIDATION_ERROR", "viewer_id must not be sent by the client", field("viewer_id"));
  }

  return {
    event_id: e.event_id,
    post_id: e.post_id,
    session_id: e.session_id,
    surface: e.surface as ViewSurface,
    started_at: e.started_at.length === 20 ? e.started_at.replace("Z", ".000Z") : e.started_at,
    dwell_ms: e.dwell_ms,
  };
}

/**
 * Versioned batch contract (schema_version=1).
 * Batch-level errors still throw. Per-event contract failures are soft-rejected
 * into `rejects` (caller writes dead-letter) so valid siblings still ingest.
 */
export function validateEventBatch(body: Record<string, unknown>): ValidatedEventBatch {
  const batch_id = newBatchId();

  if (!("schema_version" in body)) {
    throw new DbError(
      "VALIDATION_ERROR",
      `schema_version is required (current=${EVENTS_SCHEMA_VERSION})`,
      "schema_version",
    );
  }
  if (typeof body.schema_version !== "number" || !Number.isInteger(body.schema_version)) {
    throw new DbError("VALIDATION_ERROR", "schema_version must be an integer", "schema_version");
  }
  if (!SUPPORTED_EVENTS_SCHEMA_VERSIONS.has(body.schema_version)) {
    throw new DbError(
      "VALIDATION_ERROR",
      `Unsupported schema_version ${body.schema_version}; supported: ${[...SUPPORTED_EVENTS_SCHEMA_VERSIONS].join(",")}`,
      "schema_version",
    );
  }

  if (!Array.isArray(body.events)) {
    throw new DbError("VALIDATION_ERROR", "events must be an array", "events");
  }
  if (body.events.length === 0) {
    throw new DbError("VALIDATION_ERROR", "events must not be empty", "events");
  }
  if (body.events.length > MAX_EVENTS_PER_BATCH) {
    throw new DbError(
      "VALIDATION_ERROR",
      `At most ${MAX_EVENTS_PER_BATCH} events per batch`,
      "events",
    );
  }

  const events: ViewEventInput[] = [];
  const rejects: EventReject[] = [];
  for (let i = 0; i < body.events.length; i++) {
    try {
      events.push(validateViewEvent(body.events[i], i));
    } catch (err) {
      const reason =
        err instanceof DbError ? err.message : err instanceof Error ? err.message : "invalid event";
      rejects.push({ reason, index: i, event: body.events[i] });
    }
  }

  return {
    schema_version: body.schema_version,
    events,
    rejects,
    batch_id,
  };
}

const ENSURE_DEAD_LETTER = `
CREATE TABLE IF NOT EXISTS analytics_event_dead_letters (
  id               INTEGER PRIMARY KEY,
  schema_version   INTEGER,
  reason           TEXT    NOT NULL
                           CHECK (length(reason) BETWEEN 1 AND 256),
  event_json       TEXT
                           CHECK (event_json IS NULL OR length(event_json) <= 8000),
  batch_id         TEXT
                           CHECK (batch_id IS NULL OR (
                             length(batch_id) BETWEEN 8 AND 64
                             AND batch_id NOT GLOB '*[^a-zA-Z0-9_-]*'
                           )),
  created_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_analytics_dead_letters_created
  ON analytics_event_dead_letters(created_at DESC, id DESC);
`;

export function ensureAnalyticsDeadLetterTable(db = getDb()): void {
  db.exec(ENSURE_DEAD_LETTER);
}

/** Persist soft rejects (and optional batch-level poison) to the dead-letter table. */
export function writeEventDeadLetters(
  rejects: EventReject[],
  opts: { schema_version?: number | null; batch_id?: string | null } = {},
): number {
  if (rejects.length === 0) return 0;
  const db = getDb();
  ensureAnalyticsDeadLetterTable(db);
  const insert = db.prepare(
    `INSERT INTO analytics_event_dead_letters (schema_version, reason, event_json, batch_id)
     VALUES (?, ?, ?, ?)`,
  );
  const run = db.transaction((rows: EventReject[]) => {
    let n = 0;
    for (const r of rows) {
      const json =
        r.event === undefined
          ? null
          : JSON.stringify(r.event).slice(0, 8000);
      insert.run(
        opts.schema_version ?? null,
        r.reason.slice(0, 256),
        json,
        opts.batch_id ?? null,
      );
      n += 1;
    }
    return n;
  });
  return run(rejects);
}

export function countContractRejects24h(): number {
  const db = getDb();
  ensureAnalyticsDeadLetterTable(db);
  return (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM analytics_event_dead_letters
         WHERE created_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day')`,
      )
      .get() as { n: number }
  ).n;
}

/**
 * Append-only ingest with event_id idempotent dedupe (INSERT OR IGNORE).
 * viewer_id comes from the verified session only — never the request body.
 */
export function ingestViewEvents(
  events: ViewEventInput[],
  viewerId: number | null,
): {
  accepted: number;
  duplicates: number;
  rejected_missing_post: number;
  trace: QueryTrace;
} {
  const db = getDb();
  const insert = db.prepare(ANALYTICS_SQL.insertEvent);
  const exists = db.prepare("SELECT 1 AS ok FROM posts WHERE id = @post_id");

  let accepted = 0;
  let duplicates = 0;
  let rejected_missing_post = 0;

  const run = db.transaction((batch: ViewEventInput[]) => {
    for (const e of batch) {
      if (!exists.get({ post_id: e.post_id })) {
        rejected_missing_post += 1;
        continue;
      }
      const info = insert.run({
        event_id: e.event_id,
        post_id: e.post_id,
        viewer_id: viewerId,
        session_id: e.session_id,
        surface: e.surface,
        started_at: e.started_at,
        dwell_ms: e.dwell_ms,
      });
      if (info.changes === 1) accepted += 1;
      else duplicates += 1;
    }
  });
  run(events);

  return {
    accepted,
    duplicates,
    rejected_missing_post,
    trace: {
      label: "Ingest view_events",
      sql: ANALYTICS_SQL.insertEvent,
      params: {
        batch_size: events.length,
        viewer_id: viewerId,
        accepted,
        duplicates,
        rejected_missing_post,
      },
      columns: ["accepted", "duplicates", "rejected_missing_post"],
      rows: [{ accepted, duplicates, rejected_missing_post }],
      note:
        "Append-only INSERT OR IGNORE on event_id (client idempotency). viewer_id from session cookie only — never from the JSON body. Missing posts are skipped (not 500).",
    },
  };
}

export function getPostLifetimeStats(postId: number): {
  stats: PostStatsRow | null;
  trace: QueryTrace;
} {
  const params = { post_id: postId };
  const row = getDb().prepare(ANALYTICS_SQL.lifetimeByPost).get(params) as PostStatsRow | undefined;
  return {
    stats: row ?? null,
    trace: {
      label: "Lifetime stats for post #" + postId,
      sql: ANALYTICS_SQL.lifetimeByPost,
      params,
      columns: row ? Object.keys(row) : [],
      rows: row ? [row as unknown as Record<string, unknown>] : [],
      note: "Served from post_stats_lifetime (ETL rollup), not a live COUNT of view_events.",
    },
  };
}

export function getPostDailyStats(
  postId: number,
  limit = 30,
): { days: PostStatsDailyRow[]; trace: QueryTrace } {
  const lim = Math.max(1, Math.min(90, Math.floor(limit || 30)));
  const params = { post_id: postId, limit: lim };
  const days = getDb().prepare(ANALYTICS_SQL.dailyByPost).all(params) as PostStatsDailyRow[];
  return {
    days,
    trace: {
      label: "Daily stats for post #" + postId,
      sql: ANALYTICS_SQL.dailyByPost,
      params,
      columns: days[0] ? Object.keys(days[0]) : [],
      rows: days as unknown as Record<string, unknown>[],
      note: "post_stats_daily rows produced by npm run etl:views.",
    },
  };
}

/** Author-only analytics for one post (lifetime + recent days). */
export function getPostAnalyticsForAuthor(
  postId: number,
  authorId: number,
): {
  status: "ok" | "not_found" | "forbidden";
  lifetime: PostStatsRow | null;
  days: PostStatsDailyRow[];
  trace: QueryTrace[];
} {
  const author = getDb().prepare(ANALYTICS_SQL.postAuthor).get({ post_id: postId }) as
    | { author_id: number }
    | undefined;
  if (!author) return { status: "not_found", lifetime: null, days: [], trace: [] };
  if (author.author_id !== authorId) {
    return { status: "forbidden", lifetime: null, days: [], trace: [] };
  }
  const life = getPostLifetimeStats(postId);
  const daily = getPostDailyStats(postId);
  return {
    status: "ok",
    lifetime: life.stats ?? {
      post_id: postId,
      views: 0,
      unique_viewers: 0,
      total_dwell_ms: 0,
      avg_dwell_ms: 0,
      p50_dwell_ms: null,
      p90_dwell_ms: null,
      updated_at: new Date().toISOString(),
    },
    days: daily.days,
    trace: [
      {
        label: "Author ownership check",
        sql: ANALYTICS_SQL.postAuthor,
        params: { post_id: postId },
        columns: ["author_id"],
        rows: [author],
        note: "Analytics are author-only aggregates — no who-viewed list is ever returned.",
      },
      life.trace,
      daily.trace,
    ],
  };
}

export function getAuthorDashboard(
  authorId: number,
  limit = 10,
): {
  top_by_views: AuthorDashboardRow[];
  top_by_avg_dwell: AuthorDashboardRow[];
  trace: QueryTrace[];
} {
  const lim = Math.max(1, Math.min(50, Math.floor(limit || 10)));
  const params = { author_id: authorId, limit: lim };
  const top_by_views = getDb().prepare(ANALYTICS_SQL.authorTopByViews).all(params) as AuthorDashboardRow[];
  const top_by_avg_dwell = getDb()
    .prepare(ANALYTICS_SQL.authorTopByAvgDwell)
    .all(params) as AuthorDashboardRow[];
  return {
    top_by_views,
    top_by_avg_dwell,
    trace: [
      {
        label: "Author top posts by views",
        sql: ANALYTICS_SQL.authorTopByViews,
        params,
        columns: top_by_views[0] ? Object.keys(top_by_views[0]) : [],
        rows: top_by_views as unknown as Record<string, unknown>[],
        note: "JOIN posts → post_stats_lifetime. Public feeds only show view_count; this panel is author-only.",
      },
      {
        label: "Author top posts by avg dwell",
        sql: ANALYTICS_SQL.authorTopByAvgDwell,
        params,
        columns: top_by_avg_dwell[0] ? Object.keys(top_by_avg_dwell[0]) : [],
        rows: top_by_avg_dwell as unknown as Record<string, unknown>[],
        note: "Posts with at least one rolled-up view, ordered by avg_dwell_ms.",
      },
    ],
  };
}

export function requireExistingPost(postId: number) {
  if (!postExists(postId)) throw new DbError("NOT_FOUND", "Post not found");
}
