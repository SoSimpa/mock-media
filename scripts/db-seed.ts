/**
 * scripts/db-seed.ts — re-apply db/seed.sql on an existing database.
 *
 * Usage: npm run db:seed
 * Creates schema + stamps migrations first when the DB file is missing/empty.
 * Honors DATABASE_PATH (default: data/app.db).
 */
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { applyPendingMigrations, hasUsersTable, stampAllMigrations } from "../lib/migrate";
import { backfillHashtagsFromPosts } from "../lib/hashtag-backfill";
import { rebuildUserInterests, syncEngagementStats } from "../lib/etl-interest";

const dbPath = process.env.DATABASE_PATH ?? path.join(process.cwd(), "data", "app.db");
const schemaPath = path.join(process.cwd(), "db", "schema.sql");
const seedPath = path.join(process.cwd(), "db", "seed.sql");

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

db.exec(fs.readFileSync(seedPath, "utf8"));
backfillHashtagsFromPosts(db);
syncEngagementStats(db);
rebuildUserInterests(db);
db.pragma("foreign_keys = ON");

const counts = {
  users: (db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n,
  posts: (db.prepare("SELECT COUNT(*) AS n FROM posts").get() as { n: number }).n,
  comments: (db.prepare("SELECT COUNT(*) AS n FROM comments").get() as { n: number }).n,
  likes: (db.prepare("SELECT COUNT(*) AS n FROM likes").get() as { n: number }).n,
  follows: (db.prepare("SELECT COUNT(*) AS n FROM follows").get() as { n: number }).n,
  hashtags: (db.prepare("SELECT COUNT(*) AS n FROM hashtags").get() as { n: number }).n,
  bookmarks: (db.prepare("SELECT COUNT(*) AS n FROM bookmarks").get() as { n: number }).n,
  notifications: (db.prepare("SELECT COUNT(*) AS n FROM notifications").get() as { n: number }).n,
  messages: (db.prepare("SELECT COUNT(*) AS n FROM messages").get() as { n: number }).n,
};

const fk = db.pragma("foreign_key_check") as unknown[];
db.close();

if (fk.length > 0) {
  console.error("db:seed left foreign key violations:", fk);
  process.exit(1);
}

console.log(`db:seed → ${dbPath}`);
console.log(
  `  users=${counts.users} posts=${counts.posts} comments=${counts.comments} likes=${counts.likes} follows=${counts.follows}`,
);
console.log(
  `  hashtags=${counts.hashtags} bookmarks=${counts.bookmarks} notifications=${counts.notifications} messages=${counts.messages}`,
);
