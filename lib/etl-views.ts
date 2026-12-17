/**
 * lib/etl-views.ts — idempotent incremental ETL: view_events → rollups.
 *
 * Watermark on (ingested_at, event_id). Dirty (post_id, day) pairs are fully
 * recomputed from raw so re-runs are identical. --rebuild clears rollups.
 */
import type Database from "better-sqlite3";
import { VIEWS_PIPELINE } from "./analytics";

export interface EtlResult {
  processed_events: number;
  dirty_days: number;
  dirty_posts: number;
  watermark_at: string | null;
  watermark_event_id: string | null;
  rebuilt: boolean;
}

type DB = Database.Database;

interface Watermark {
  watermark_at: string;
  watermark_event_id: string | null;
}

interface RawEvent {
  event_id: string;
  post_id: number;
  viewer_id: number | null;
  session_id: string;
  started_at: string;
  dwell_ms: number;
  ingested_at: string;
}

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx]!;
}

function dayOf(iso: string): string {
  return iso.slice(0, 10);
}

function viewerKey(viewerId: number | null, sessionId: string): string {
  return viewerId !== null ? "u:" + viewerId : "s:" + sessionId;
}

function getWatermark(db: DB): Watermark | null {
  return (
    (db
      .prepare(
        "SELECT watermark_at, watermark_event_id FROM etl_watermarks WHERE pipeline = ?",
      )
      .get(VIEWS_PIPELINE) as Watermark | undefined) ?? null
  );
}

function setWatermark(db: DB, at: string, eventId: string | null) {
  db.prepare(
    [
      "INSERT INTO etl_watermarks (pipeline, watermark_at, watermark_event_id, updated_at)",
      "VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
      "ON CONFLICT(pipeline) DO UPDATE SET",
      "  watermark_at = excluded.watermark_at,",
      "  watermark_event_id = excluded.watermark_event_id,",
      "  updated_at = excluded.updated_at",
    ].join(" "),
  ).run(VIEWS_PIPELINE, at, eventId);
}

function selectNewEvents(db: DB, wm: Watermark | null): RawEvent[] {
  if (!wm) {
    return db
      .prepare(
        [
          "SELECT event_id, post_id, viewer_id, session_id, started_at, dwell_ms, ingested_at",
          "FROM view_events",
          "ORDER BY ingested_at ASC, event_id ASC",
        ].join(" "),
      )
      .all() as RawEvent[];
  }
  return db
    .prepare(
      [
        "SELECT event_id, post_id, viewer_id, session_id, started_at, dwell_ms, ingested_at",
        "FROM view_events",
        "WHERE ingested_at > @at",
        "   OR (ingested_at = @at AND event_id > @eid)",
        "ORDER BY ingested_at ASC, event_id ASC",
      ].join(" "),
    )
    .all({ at: wm.watermark_at, eid: wm.watermark_event_id ?? "" }) as RawEvent[];
}

function aggregateEvents(events: RawEvent[]): {
  views: number;
  unique_viewers: number;
  total_dwell_ms: number;
  avg_dwell_ms: number;
  p50_dwell_ms: number | null;
  p90_dwell_ms: number | null;
} {
  const viewers = new Set<string>();
  const dwells: number[] = [];
  let total = 0;
  for (const e of events) {
    viewers.add(viewerKey(e.viewer_id, e.session_id));
    dwells.push(e.dwell_ms);
    total += e.dwell_ms;
  }
  dwells.sort((a, b) => a - b);
  const views = events.length;
  return {
    views,
    unique_viewers: viewers.size,
    total_dwell_ms: total,
    avg_dwell_ms: views === 0 ? 0 : total / views,
    p50_dwell_ms: percentile(dwells, 50),
    p90_dwell_ms: percentile(dwells, 90),
  };
}

function recomputeDay(db: DB, postId: number, day: string) {
  const rows = db
    .prepare(
      [
        "SELECT event_id, post_id, viewer_id, session_id, started_at, dwell_ms, ingested_at",
        "FROM view_events",
        "WHERE post_id = @post_id AND substr(started_at, 1, 10) = @day",
      ].join(" "),
    )
    .all({ post_id: postId, day }) as RawEvent[];

  if (rows.length === 0) {
    db.prepare("DELETE FROM post_stats_daily WHERE post_id = @post_id AND day = @day").run({
      post_id: postId,
      day,
    });
    return;
  }

  const agg = aggregateEvents(rows);
  db.prepare(
    [
      "INSERT INTO post_stats_daily",
      "(post_id, day, views, unique_viewers, total_dwell_ms, avg_dwell_ms, p50_dwell_ms, p90_dwell_ms, updated_at)",
      "VALUES (@post_id, @day, @views, @unique_viewers, @total_dwell_ms, @avg_dwell_ms, @p50_dwell_ms, @p90_dwell_ms,",
      "  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
      "ON CONFLICT(post_id, day) DO UPDATE SET",
      "  views = excluded.views,",
      "  unique_viewers = excluded.unique_viewers,",
      "  total_dwell_ms = excluded.total_dwell_ms,",
      "  avg_dwell_ms = excluded.avg_dwell_ms,",
      "  p50_dwell_ms = excluded.p50_dwell_ms,",
      "  p90_dwell_ms = excluded.p90_dwell_ms,",
      "  updated_at = excluded.updated_at",
    ].join(" "),
  ).run({
    post_id: postId,
    day,
    ...agg,
  });
}

function recomputeLifetime(db: DB, postId: number) {
  const rows = db
    .prepare(
      [
        "SELECT event_id, post_id, viewer_id, session_id, started_at, dwell_ms, ingested_at",
        "FROM view_events WHERE post_id = @post_id",
      ].join(" "),
    )
    .all({ post_id: postId }) as RawEvent[];

  if (rows.length === 0) {
    db.prepare("DELETE FROM post_stats_lifetime WHERE post_id = @post_id").run({ post_id: postId });
    return;
  }

  const agg = aggregateEvents(rows);
  db.prepare(
    [
      "INSERT INTO post_stats_lifetime",
      "(post_id, views, unique_viewers, total_dwell_ms, avg_dwell_ms, p50_dwell_ms, p90_dwell_ms, updated_at)",
      "VALUES (@post_id, @views, @unique_viewers, @total_dwell_ms, @avg_dwell_ms, @p50_dwell_ms, @p90_dwell_ms,",
      "  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
      "ON CONFLICT(post_id) DO UPDATE SET",
      "  views = excluded.views,",
      "  unique_viewers = excluded.unique_viewers,",
      "  total_dwell_ms = excluded.total_dwell_ms,",
      "  avg_dwell_ms = excluded.avg_dwell_ms,",
      "  p50_dwell_ms = excluded.p50_dwell_ms,",
      "  p90_dwell_ms = excluded.p90_dwell_ms,",
      "  updated_at = excluded.updated_at",
    ].join(" "),
  ).run({ post_id: postId, ...agg });
}

export function runViewsEtl(db: DB, opts: { rebuild?: boolean } = {}): EtlResult {
  db.pragma("foreign_keys = ON");
  const rebuild = Boolean(opts.rebuild);

  if (rebuild) {
    db.exec("DELETE FROM post_stats_daily; DELETE FROM post_stats_lifetime; DELETE FROM etl_watermarks WHERE pipeline = 'views';");
  }

  const wm = rebuild ? null : getWatermark(db);
  const events = selectNewEvents(db, wm);

  if (events.length === 0 && !rebuild) {
    return {
      processed_events: 0,
      dirty_days: 0,
      dirty_posts: 0,
      watermark_at: wm?.watermark_at ?? null,
      watermark_event_id: wm?.watermark_event_id ?? null,
      rebuilt: false,
    };
  }

  // On rebuild with no watermark path, process all events for dirty discovery,
  // then recompute every post that has any events.
  const dirtyDays = new Set<string>();
  const dirtyPosts = new Set<number>();

  if (rebuild) {
    const allPosts = db.prepare("SELECT DISTINCT post_id FROM view_events").all() as { post_id: number }[];
    for (const p of allPosts) dirtyPosts.add(p.post_id);
    const allDays = db
      .prepare("SELECT DISTINCT post_id, substr(started_at, 1, 10) AS day FROM view_events")
      .all() as { post_id: number; day: string }[];
    for (const r of allDays) dirtyDays.add(r.post_id + "|" + r.day);
  } else {
    for (const e of events) {
      dirtyPosts.add(e.post_id);
      dirtyDays.add(e.post_id + "|" + dayOf(e.started_at));
    }
  }

  const tx = db.transaction(() => {
    for (const key of dirtyDays) {
      const [postIdStr, day] = key.split("|");
      recomputeDay(db, Number(postIdStr), day!);
    }
    for (const postId of dirtyPosts) {
      recomputeLifetime(db, postId);
    }

    // Advance watermark to max (ingested_at, event_id) across ALL events when
    // rebuilding, else across the processed batch.
    const tip = db
      .prepare(
        [
          "SELECT ingested_at, event_id FROM view_events",
          "ORDER BY ingested_at DESC, event_id DESC LIMIT 1",
        ].join(" "),
      )
      .get() as { ingested_at: string; event_id: string } | undefined;

    if (tip) setWatermark(db, tip.ingested_at, tip.event_id);
  });
  tx();

  const tipWm = getWatermark(db);
  return {
    processed_events: rebuild
      ? (db.prepare("SELECT COUNT(*) AS n FROM view_events").get() as { n: number }).n
      : events.length,
    dirty_days: dirtyDays.size,
    dirty_posts: dirtyPosts.size,
    watermark_at: tipWm?.watermark_at ?? null,
    watermark_event_id: tipWm?.watermark_event_id ?? null,
    rebuilt: rebuild,
  };
}
