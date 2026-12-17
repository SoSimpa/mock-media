/**
 * lib/migrate.ts — apply numbered SQL migrations under db/migrations/.
 * Owner: Database Manager. SERVER ONLY.
 *
 * Fresh installs: db/schema.sql already includes the full Milestone 2 schema.
 * After applying schema.sql, stamp every migration id so they are not re-run
 * (ALTER TABLE ADD COLUMN would fail on columns that already exist).
 *
 * Existing Milestone 1 databases: run pending *.sql files in sorted order and
 * record each id in schema_migrations.
 */
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

type DB = Database.Database;

export const MIGRATIONS_DIR = path.join(process.cwd(), "db", "migrations");

const ENSURE_MIGRATIONS_TABLE = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  id          TEXT    NOT NULL PRIMARY KEY,
  applied_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
`;

/** Sorted migration basenames without .sql, e.g. ["001_m2_foundation"]. */
export function listMigrationIds(migrationsDir = MIGRATIONS_DIR): string[] {
  if (!fs.existsSync(/*turbopackIgnore: true*/ migrationsDir)) return [];
  return fs
    .readdirSync(/*turbopackIgnore: true*/ migrationsDir)
    .filter((f) => /^\d+_.+\.sql$/i.test(f))
    .sort()
    .map((f) => f.replace(/\.sql$/i, ""));
}

export function appliedMigrationIds(db: DB): string[] {
  db.exec(ENSURE_MIGRATIONS_TABLE);
  return (
    db.prepare("SELECT id FROM schema_migrations ORDER BY id").all() as { id: string }[]
  ).map((r) => r.id);
}

function stampMigration(db: DB, id: string) {
  db.prepare("INSERT OR IGNORE INTO schema_migrations (id) VALUES (?)").run(id);
}

/** Mark every on-disk migration as applied without executing SQL (fresh schema.sql). */
export function stampAllMigrations(db: DB, migrationsDir = MIGRATIONS_DIR): string[] {
  db.exec(ENSURE_MIGRATIONS_TABLE);
  const ids = listMigrationIds(migrationsDir);
  const insert = db.prepare("INSERT OR IGNORE INTO schema_migrations (id) VALUES (?)");
  const stamp = db.transaction((migrationIds: string[]) => {
    for (const id of migrationIds) insert.run(id);
  });
  stamp(ids);
  return ids;
}

/**
 * Run any migration files not yet recorded in schema_migrations.
 * Returns the ids that were executed.
 */
export function applyPendingMigrations(db: DB, migrationsDir = MIGRATIONS_DIR): string[] {
  db.pragma("foreign_keys = ON");
  db.exec(ENSURE_MIGRATIONS_TABLE);

  const applied = new Set(appliedMigrationIds(db));
  const pending = listMigrationIds(migrationsDir).filter((id) => !applied.has(id));
  const ran: string[] = [];

  for (const id of pending) {
    const sqlPath = path.join(migrationsDir, `${id}.sql`);
    const sql = fs.readFileSync(/*turbopackIgnore: true*/ sqlPath, "utf8");
    const runOne = db.transaction(() => {
      db.exec(sql);
      stampMigration(db, id);
    });
    runOne();
    ran.push(id);
  }

  return ran;
}

/** True when the users table already exists (non-empty schema). */
export function hasUsersTable(db: DB): boolean {
  const row = db
    .prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'users'")
    .get() as { n: number };
  return row.n > 0;
}
