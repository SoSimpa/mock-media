/**
 * lib/dq-views.ts — data-quality checks for view analytics.
 * Fails loudly (throws) when any check fails.
 */
import type Database from "better-sqlite3";

export interface DqFailure {
  check: string;
  detail: string;
  count: number;
}

export interface DqResult {
  ok: boolean;
  failures: DqFailure[];
  checked_at: string;
}

type DB = Database.Database;

function fail(failures: DqFailure[], check: string, detail: string, count: number) {
  if (count > 0) failures.push({ check, detail, count });
}

export function runViewsDq(db: DB): DqResult {
  db.pragma("foreign_keys = ON");
  const failures: DqFailure[] = [];

  // Nulls that should never appear on NOT NULL columns (defense in depth).
  const nullEvents = (
    db
      .prepare(
        [
          "SELECT COUNT(*) AS n FROM view_events WHERE",
          "  event_id IS NULL OR post_id IS NULL OR session_id IS NULL",
          "  OR surface IS NULL OR started_at IS NULL OR dwell_ms IS NULL OR ingested_at IS NULL",
        ].join(" "),
      )
      .get() as { n: number }
  ).n;
  fail(failures, "nulls_raw", "view_events has unexpected NULLs in required columns", nullEvents);

  // Duplicate event_ids (PRIMARY KEY should prevent; still check).
  const dupes = (
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM (SELECT event_id FROM view_events GROUP BY event_id HAVING COUNT(*) > 1)",
      )
      .get() as { n: number }
  ).n;
  fail(failures, "dupes_event_id", "Duplicate event_id rows in view_events", dupes);

  // Negative / absurd dwell (above 5 min cap or negative).
  const badDwell = (
    db
      .prepare("SELECT COUNT(*) AS n FROM view_events WHERE dwell_ms < 0 OR dwell_ms > 300000")
      .get() as { n: number }
  ).n;
  fail(failures, "absurd_dwell", "view_events.dwell_ms outside 0..300000", badDwell);

  // Orphaned post ids (FK should prevent; PRAGMA + explicit).
  const orphans = (
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM view_events e LEFT JOIN posts p ON p.id = e.post_id WHERE p.id IS NULL",
      )
      .get() as { n: number }
  ).n;
  fail(failures, "orphaned_post_ids", "view_events rows with no matching posts.id", orphans);

  const fk = db.prepare("PRAGMA foreign_key_check").all() as unknown[];
  fail(failures, "foreign_key_check", "PRAGMA foreign_key_check reported rows", fk.length);

  // Rollup vs raw: lifetime views must equal COUNT(*) of raw events per post.
  const driftLifetime = (
    db
      .prepare(
        [
          "SELECT COUNT(*) AS n FROM (",
          "  SELECT p.post_id FROM post_stats_lifetime p",
          "  LEFT JOIN (SELECT post_id, COUNT(*) AS c FROM view_events GROUP BY post_id) r",
          "    ON r.post_id = p.post_id",
          "  WHERE p.views <> COALESCE(r.c, 0)",
          "  UNION ALL",
          "  SELECT e.post_id FROM (SELECT post_id, COUNT(*) AS c FROM view_events GROUP BY post_id) e",
          "  LEFT JOIN post_stats_lifetime p ON p.post_id = e.post_id",
          "  WHERE COALESCE(p.views, 0) <> e.c",
          ")",
        ].join(" "),
      )
      .get() as { n: number }
  ).n;
  fail(
    failures,
    "rollup_vs_raw_lifetime",
    "post_stats_lifetime.views does not match COUNT(view_events) for some posts — run etl:views --rebuild",
    driftLifetime,
  );

  // Daily rollup vs raw for each (post_id, day).
  const driftDaily = (
    db
      .prepare(
        [
          "SELECT COUNT(*) AS n FROM (",
          "  SELECT d.post_id, d.day FROM post_stats_daily d",
          "  LEFT JOIN (",
          "    SELECT post_id, substr(started_at,1,10) AS day, COUNT(*) AS c",
          "    FROM view_events GROUP BY post_id, substr(started_at,1,10)",
          "  ) r ON r.post_id = d.post_id AND r.day = d.day",
          "  WHERE d.views <> COALESCE(r.c, 0)",
          ")",
        ].join(" "),
      )
      .get() as { n: number }
  ).n;
  fail(
    failures,
    "rollup_vs_raw_daily",
    "post_stats_daily.views does not match raw events for some (post_id, day)",
    driftDaily,
  );

  // unique_viewers cannot exceed views.
  const badUniques = (
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM post_stats_lifetime WHERE unique_viewers > views OR unique_viewers < 0",
      )
      .get() as { n: number }
  ).n;
  fail(failures, "unique_gt_views", "unique_viewers > views or negative in lifetime", badUniques);

  return {
    ok: failures.length === 0,
    failures,
    checked_at: new Date().toISOString(),
  };
}

/** Run DQ and throw if any check failed. */
export function assertViewsDq(db: DB): DqResult {
  const result = runViewsDq(db);
  if (!result.ok) {
    const msg = result.failures.map((f) => `${f.check}(${f.count}): ${f.detail}`).join("; ");
    throw new Error("DQ FAILED: " + msg);
  }
  return result;
}
