/**
 * Rebuild user_interest (+ optional engagement sync) from likes/reposts/comments.
 * Usage: npm run etl:interest:ts
 */
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { applyPendingMigrations, hasUsersTable, stampAllMigrations } from "../lib/migrate";
import { rebuildUserInterests, syncEngagementStats } from "../lib/etl-interest";
import { beginPipelineRun, finishPipelineRun } from "../lib/pipeline-runs";

const dbPath = process.env.DATABASE_PATH ?? path.join(process.cwd(), "data", "app.db");
const schemaPath = path.join(process.cwd(), "db", "schema.sql");

fs.mkdirSync(path.dirname(dbPath), { recursive: true });
const db = new Database(dbPath);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

if (!hasUsersTable(db)) {
  db.exec(fs.readFileSync(schemaPath, "utf8"));
  stampAllMigrations(db);
} else {
  applyPendingMigrations(db);
}

const handle = beginPipelineRun(db, {
  job_name: "etl_interest",
  asset_key: "interest_etl",
  meta: { source: "typescript" },
});
try {
  const synced = syncEngagementStats(db);
  const result = rebuildUserInterests(db);
  finishPipelineRun(db, handle, {
    status: "success",
    rows_in: synced,
    rows_out: result.rows,
    meta: { users: result.users, rows: result.rows, engagement_rows: synced },
  });
  console.log(`etl:interest → ${dbPath}`);
  console.log(`  engagement rows touched≈${synced}`);
  console.log(`  user_interest users=${result.users} rows=${result.rows}`);
} catch (err) {
  finishPipelineRun(db, handle, {
    status: "failed",
    error: err instanceof Error ? err.message : String(err),
  });
  throw err;
} finally {
  db.close();
}
