/**
 * scripts/db-reset.ts — delete the SQLite file and recreate schema + seed.
 *
 * Usage: npm run db:reset
 * Honors DATABASE_PATH (default: data/app.db).
 */
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { stampAllMigrations } from "../lib/migrate";

const dbPath = process.env.DATABASE_PATH ?? path.join(process.cwd(), "data", "app.db");
const schemaPath = path.join(process.cwd(), "db", "schema.sql");
const seedPath = path.join(process.cwd(), "db", "seed.sql");

function rmIfExists(p: string) {
  if (fs.existsSync(p)) fs.unlinkSync(p);
}

fs.mkdirSync(path.dirname(dbPath), { recursive: true });
rmIfExists(dbPath);
rmIfExists(`${dbPath}-wal`);
rmIfExists(`${dbPath}-shm`);

const db = new Database(dbPath);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.exec(fs.readFileSync(schemaPath, "utf8"));
stampAllMigrations(db);
db.exec(fs.readFileSync(seedPath, "utf8"));
db.pragma("foreign_keys = ON");

const counts = {
  users: (db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n,
  posts: (db.prepare("SELECT COUNT(*) AS n FROM posts").get() as { n: number }).n,
  hashtags: (db.prepare("SELECT COUNT(*) AS n FROM hashtags").get() as { n: number }).n,
  notifications: (db.prepare("SELECT COUNT(*) AS n FROM notifications").get() as { n: number }).n,
  messages: (db.prepare("SELECT COUNT(*) AS n FROM messages").get() as { n: number }).n,
  migrations: (db.prepare("SELECT COUNT(*) AS n FROM schema_migrations").get() as { n: number }).n,
};

db.close();

console.log(`db:reset → ${dbPath}`);
console.log(
  `  users=${counts.users} posts=${counts.posts} hashtags=${counts.hashtags} notifications=${counts.notifications} messages=${counts.messages} migrations=${counts.migrations}`,
);
console.log("  Demo logins: anton_v / password123 (and other seeded usernames)");
