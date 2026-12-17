/**
 * scripts/seed-view-events.ts — synthetic realistic view_events for ETL/DQ demos.
 *
 * Usage:
 *   npm run seed:views
 *   npm run seed:views -- --count=100000
 *   npm run seed:views -- --count=5000 --days=14
 *
 * Does not commit data/; DATABASE_PATH honored. Idempotent on event_id prefix.
 */
import { randomBytes } from "node:crypto";
import { getDb, closeDb } from "../lib/db";
import { DWELL_CAP_MS } from "../lib/analytics";

function argNum(name: string, fallback: number): number {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (!hit) return fallback;
  const n = Number(hit.split("=")[1]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

const count = argNum("count", 10_000);
const days = argNum("days", 21);
const surfaces = ["feed", "profile", "post"] as const;

function randInt(min: number, max: number) {
  return min + Math.floor(Math.random() * (max - min + 1));
}

function pick<T>(arr: T[]): T {
  return arr[randInt(0, arr.length - 1)]!;
}

/** Skewed dwell: many short, some long, capped. */
function sampleDwellMs(): number {
  const u = Math.random();
  if (u < 0.55) return randInt(1000, 4000);
  if (u < 0.85) return randInt(4000, 20000);
  if (u < 0.97) return randInt(20000, 90000);
  return randInt(90000, DWELL_CAP_MS);
}

function isoDaysAgo(dayOffset: number, msInDay: number): string {
  const d = new Date(Date.now() - dayOffset * 86_400_000 - msInDay);
  return d.toISOString();
}

const db = getDb();
const postIds = (db.prepare("SELECT id FROM posts ORDER BY id").all() as { id: number }[]).map(
  (r) => r.id,
);
const userIds = (db.prepare("SELECT id FROM users ORDER BY id").all() as { id: number }[]).map(
  (r) => r.id,
);

if (postIds.length === 0) {
  console.error("No posts — run npm run db:seed first");
  closeDb();
  process.exit(1);
}

const insert = db.prepare(
  [
    "INSERT OR IGNORE INTO view_events",
    "(event_id, post_id, viewer_id, session_id, surface, started_at, dwell_ms, ingested_at)",
    "VALUES (@event_id, @post_id, @viewer_id, @session_id, @surface, @started_at, @dwell_ms, @ingested_at)",
  ].join(" "),
);

const prefix = "syn_" + randomBytes(4).toString("hex") + "_";
let accepted = 0;

const tx = db.transaction((n: number) => {
  for (let i = 0; i < n; i++) {
    const dayOffset = randInt(0, days - 1);
    const started = isoDaysAgo(dayOffset, randInt(0, 86_400_000 - 1));
    const ingested = started; // synthetic: ingested ≈ started
    // ~70% logged-in viewers
    const viewer_id = Math.random() < 0.7 ? pick(userIds) : null;
    const session_id = "sess_" + randomBytes(8).toString("hex");
    const info = insert.run({
      event_id: prefix + String(i).padStart(8, "0"),
      post_id: pick(postIds),
      viewer_id,
      session_id,
      surface: pick([...surfaces]),
      started_at: started,
      dwell_ms: sampleDwellMs(),
      ingested_at: ingested,
    });
    if (info.changes === 1) accepted += 1;
  }
});

const t0 = Date.now();
tx(count);
const ms = Date.now() - t0;

console.log(
  JSON.stringify(
    {
      requested: count,
      accepted,
      days,
      posts: postIds.length,
      prefix,
      elapsed_ms: ms,
      hint: "Next: npm run etl:views && npm run dq:views",
    },
    null,
    2,
  ),
);

closeDb();
