/**
 * Rebuild user_interest (+ optional engagement sync) from likes/reposts/comments.
 * Usage: npm run etl:interest
 */
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { applyPendingMigrations, hasUsersTable, stampAllMigrations } from "../lib/migrate";
import { rebuildUserInterests, syncEngagementStats } from "../lib/etl-interest";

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

const synced = syncEngagementStats(db);
const result = rebuildUserInterests(db);
db.close();

console.log(`etl:interest → ${dbPath}`);
console.log(`  engagement rows touched≈${synced}`);
console.log(`  user_interest users=${result.users} rows=${result.rows}`);
