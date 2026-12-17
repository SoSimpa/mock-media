/**
 * Scale benchmark for view analytics (5–10M synthetic events).
 *
 * Creates a throwaway SQLite DB (never the app data/), measures:
 *   - seed throughput
 *   - naive raw rollup query (before) vs post_stats_lifetime PK (after)
 *   - EXPLAIN QUERY PLAN for both
 *   - ETL rebuild wall time
 *
 * Usage:
 *   npm run bench:views                 # default 5_000_000
 *   npm run bench:views -- --count=10000000
 *   npm run bench:views -- --count=50000 --keep  # keep DB under benchmarks/out/
 *
 * Outputs JSON to stdout and writes docs-ready numbers when --write-docs is set
 * (rewrites timing tables in docs/benchmarks.md). Datasets stay gitignored.
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { applyPendingMigrations, hasUsersTable, stampAllMigrations } from "../lib/migrate";
import { DWELL_CAP_MS } from "../lib/analytics";

function argNum(name: string, fallback: number): number {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (!hit) return fallback;
  const n = Number(hit.split("=")[1]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function hasFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

const count = argNum("count", 5_000_000);
const days = argNum("days", 30);
const batchSize = argNum("batch", 25_000);
const keep = hasFlag("keep");
const writeDocs = hasFlag("write-docs");
const surfaces = ["feed", "profile", "post"] as const;

function randInt(min: number, max: number) {
  return min + Math.floor(Math.random() * (max - min + 1));
}

function pick<T>(arr: readonly T[]): T {
  return arr[randInt(0, arr.length - 1)]!;
}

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

function explain(db: Database.Database, sql: string): string {
  const rows = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as {
    id: number;
    parent: number;
    notused: number;
    detail: string;
  }[];
  return rows.map((r) => r.detail).join("\n");
}

function timeMs(fn: () => void): number {
  const t0 = performance.now();
  fn();
  return Math.round(performance.now() - t0);
}

const root = process.cwd();
const outDir = path.join(root, "benchmarks", "out");
fs.mkdirSync(outDir, { recursive: true });
const dbPath = keep
  ? path.join(outDir, `bench_${count}_${Date.now()}.db`)
  : path.join(os.tmpdir(), `mock-media-bench-${process.pid}.db`);

for (const p of [dbPath, dbPath + "-wal", dbPath + "-shm"]) {
  try {
    fs.unlinkSync(p);
  } catch {
    /* ok */
  }
}

const schemaSql = fs.readFileSync(path.join(root, "db", "schema.sql"), "utf8");
const seedSql = fs.readFileSync(path.join(root, "db", "seed.sql"), "utf8");

const db = new Database(dbPath);
db.pragma("journal_mode = WAL");
db.pragma("synchronous = NORMAL");
db.pragma("foreign_keys = ON");
db.pragma("temp_store = MEMORY");
db.exec(schemaSql);
stampAllMigrations(db);
if (!hasUsersTable(db)) throw new Error("schema failed");
db.exec(seedSql);
applyPendingMigrations(db);

const postIds = (db.prepare("SELECT id FROM posts ORDER BY id").all() as { id: number }[]).map(
  (r) => r.id,
);
const userIds = (db.prepare("SELECT id FROM users ORDER BY id").all() as { id: number }[]).map(
  (r) => r.id,
);
if (postIds.length === 0) throw new Error("no posts after seed");

const samplePostId = postIds[0]!;

const NAIVE_SQL = [
  "SELECT COUNT(*) AS views, AVG(dwell_ms) AS avg_dwell_ms",
  "FROM view_events WHERE post_id = ?",
].join(" ");
const ROLLUP_SQL = [
  "SELECT post_id, views, unique_viewers, total_dwell_ms, avg_dwell_ms,",
  "  p50_dwell_ms, p90_dwell_ms, updated_at",
  "FROM post_stats_lifetime WHERE post_id = ?",
].join(" ");

const explainBeforeEmpty = explain(db, NAIVE_SQL.replace("?", String(samplePostId)));
const explainAfterEmpty = explain(db, ROLLUP_SQL.replace("?", String(samplePostId)));

const insert = db.prepare(
  [
    "INSERT INTO view_events",
    "(event_id, post_id, viewer_id, session_id, surface, started_at, dwell_ms, ingested_at)",
    "VALUES (@event_id, @post_id, @viewer_id, @session_id, @surface, @started_at, @dwell_ms, @ingested_at)",
  ].join(" "),
);

const prefix = "b_" + randomBytes(3).toString("hex") + "_";

const insertBatch = db.transaction((start: number, n: number) => {
  for (let i = 0; i < n; i++) {
    const idx = start + i;
    const dayOffset = randInt(0, days - 1);
    const started = isoDaysAgo(dayOffset, randInt(0, 86_400_000 - 1));
    const viewer_id = Math.random() < 0.7 ? pick(userIds) : null;
    insert.run({
      event_id: prefix + String(idx).padStart(10, "0"),
      post_id: pick(postIds),
      viewer_id,
      session_id: "sess_" + String((idx % 50_000) + 10_000).padStart(8, "0"),
      surface: pick(surfaces),
      started_at: started,
      dwell_ms: sampleDwellMs(),
      ingested_at: started,
    });
  }
});

const seedMs = timeMs(() => {
  for (let start = 0; start < count; start += batchSize) {
    const n = Math.min(batchSize, count - start);
    insertBatch(start, n);
    if ((start / batchSize) % 20 === 0) {
      process.stderr.write(`seed ${start + n}/${count}\n`);
    }
  }
});

db.pragma("wal_checkpoint(TRUNCATE)");

const explainBefore = explain(db, NAIVE_SQL.replace("?", String(samplePostId)));
const naiveMs = timeMs(() => {
  db.prepare(NAIVE_SQL).get(samplePostId);
});
// Warm + median-ish: run 3 times, take last
let naiveMsHot = 0;
for (let i = 0; i < 3; i++) {
  naiveMsHot = timeMs(() => {
    db.prepare(NAIVE_SQL).get(samplePostId);
  });
}

const eventCount = (
  db.prepare("SELECT COUNT(*) AS n FROM view_events").get() as { n: number }
).n;
const dbBytes = fs.statSync(dbPath).size;

db.close();

// ETL via Python CLI against this DB
const etlT0 = performance.now();
execFileSync(
  "bash",
  [path.join(root, "scripts", "run-python.sh"), "mm-etl-views", "--rebuild", "--db", dbPath],
  { cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, DATABASE_PATH: dbPath } },
);
const etlMs = Math.round(performance.now() - etlT0);

const db2 = new Database(dbPath, { readonly: true });
db2.pragma("foreign_keys = ON");
const explainAfter = explain(db2, ROLLUP_SQL.replace("?", String(samplePostId)));
let rollupMsHot = 0;
for (let i = 0; i < 3; i++) {
  rollupMsHot = timeMs(() => {
    db2.prepare(ROLLUP_SQL).get(samplePostId);
  });
}
const lifetimeRows = (
  db2.prepare("SELECT COUNT(*) AS n FROM post_stats_lifetime").get() as { n: number }
).n;
const rollupRow = db2.prepare(ROLLUP_SQL).get(samplePostId) as
  | { views: number; avg_dwell_ms: number }
  | undefined;
db2.close();

const result = {
  host: os.hostname(),
  platform: `${os.type()} ${os.release()}`,
  node: process.version,
  count_requested: count,
  events: eventCount,
  posts: postIds.length,
  days,
  db_path: keep ? dbPath : "(tmpdir, deleted)",
  db_bytes: dbBytes,
  db_mb: Math.round((dbBytes / (1024 * 1024)) * 10) / 10,
  seed_ms: seedMs,
  seed_events_per_sec: Math.round(eventCount / (seedMs / 1000)),
  etl_rebuild_ms: etlMs,
  lifetime_rows: lifetimeRows,
  sample_post_id: samplePostId,
  sample_rollup: rollupRow ?? null,
  before: {
    label: "naive COUNT/AVG on view_events by post_id",
    sql: NAIVE_SQL,
    explain: explainBefore,
    explain_empty_db: explainBeforeEmpty,
    cold_ms: naiveMs,
    hot_ms: naiveMsHot,
  },
  after: {
    label: "post_stats_lifetime PK lookup",
    sql: ROLLUP_SQL,
    explain: explainAfter,
    explain_empty_db: explainAfterEmpty,
    hot_ms: rollupMsHot,
  },
  speedup_x:
    naiveMsHot > 0
      ? Math.round((naiveMsHot / Math.max(rollupMsHot, 0.1)) * 10) / 10
      : null,
};

console.log(JSON.stringify(result, null, 2));

const reportPath = path.join(outDir, `bench_${count}_latest.json`);
fs.writeFileSync(reportPath, JSON.stringify(result, null, 2));
process.stderr.write(`wrote ${reportPath}\n`);

if (writeDocs) {
  const docsPath = path.join(root, "docs", "benchmarks.md");
  let md = fs.readFileSync(docsPath, "utf8");
  const stamp = new Date().toISOString();
  const block = [
    `<!-- BENCH_NUMBERS_BEGIN -->`,
    `Captured **${stamp}** on \`${result.platform}\` / Node ${result.node}.`,
    ``,
    `| Metric | Value |`,
    `|---|---|`,
    `| Events | **${eventCount.toLocaleString()}** |`,
    `| DB size (after seed) | ${result.db_mb} MB |`,
    `| Seed wall time | ${(seedMs / 1000).toFixed(1)}s (${result.seed_events_per_sec.toLocaleString()} events/s) |`,
    `| ETL \`--rebuild\` | ${(etlMs / 1000).toFixed(1)}s |`,
    `| Lifetime rollup rows | ${lifetimeRows} |`,
    `| Naive \`COUNT/AVG\` hot | **${naiveMsHot} ms** |`,
    `| \`post_stats_lifetime\` PK hot | **${rollupMsHot} ms** |`,
    `| Speedup | **~${result.speedup_x}×** |`,
    ``,
    `### EXPLAIN — before (naive raw scan)`,
    ``,
    "```",
    explainBefore,
    "```",
    ``,
    `### EXPLAIN — after (lifetime rollup PK)`,
    ``,
    "```",
    explainAfter,
    "```",
    `<!-- BENCH_NUMBERS_END -->`,
  ].join("\n");
  if (md.includes("<!-- BENCH_NUMBERS_BEGIN -->")) {
    md = md.replace(
      /<!-- BENCH_NUMBERS_BEGIN -->[\s\S]*?<!-- BENCH_NUMBERS_END -->/,
      block,
    );
  } else {
    md += "\n\n" + block + "\n";
  }
  fs.writeFileSync(docsPath, md);
  process.stderr.write(`updated ${docsPath}\n`);
}

if (!keep) {
  for (const p of [dbPath, dbPath + "-wal", dbPath + "-shm"]) {
    try {
      fs.unlinkSync(p);
    } catch {
      /* ok */
    }
  }
}
