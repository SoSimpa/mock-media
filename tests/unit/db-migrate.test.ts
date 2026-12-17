import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import {
  applyPendingMigrations,
  appliedMigrationIds,
  listMigrationIds,
  stampAllMigrations,
} from '../../lib/migrate'

const ROOT = path.resolve(__dirname, '../..')
const M1_SCHEMA = `
PRAGMA foreign_keys = ON;
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  bio TEXT,
  avatar_url TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE TABLE posts (
  id INTEGER PRIMARY KEY,
  author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE TABLE comments (
  id INTEGER PRIMARY KEY,
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_comment_id INTEGER,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE TABLE likes (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, post_id)
) WITHOUT ROWID;
CREATE TABLE follows (
  follower_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  followee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (follower_id, followee_id),
  CHECK (follower_id <> followee_id)
) WITHOUT ROWID;
`

const HASH = '$2b$10$QH61VXveVgvsWgBrDzEQAuzbqm7ZrJ3EUQo8TJVBJ7C6P7xA.LnJK'

let dir: string
let dbPath: string

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-media-migrate-'))
  dbPath = path.join(dir, 'test.db')
})

afterEach(() => {
  if (dir) fs.rmSync(dir, { recursive: true, force: true })
})

describe('migrations list', () => {
  it('discovers numbered SQL migrations on disk', () => {
    const ids = listMigrationIds()
    expect(ids.length).toBeGreaterThanOrEqual(1)
    expect(ids[0]).toMatch(/^\d+_/)
    expect(ids).toContain('001_m2_foundation')
    expect(ids).toContain('002_m25_view_analytics')
    expect(ids).toContain('004_ranked_feed_hashtags')
  })
})

describe('M1 → M2 upgrade path', () => {
  it('applies 001_m2_foundation (+ later migrations) and is idempotent on a second run', () => {
    const db = new Database(dbPath)
    db.pragma('foreign_keys = ON')
    db.exec(M1_SCHEMA)
    db.prepare(
      "INSERT INTO users (id, username, email, password_hash, display_name) VALUES (1, 'anton_v', 'a@example.com', ?, 'Anton')",
    ).run(HASH)
    db.prepare("INSERT INTO posts (id, author_id, body) VALUES (1, 1, 'hello foreign keys')").run()

    const first = applyPendingMigrations(db)
    expect(first).toContain('001_m2_foundation')
    expect(first).toContain('002_m25_view_analytics')
    expect(first).toContain('004_ranked_feed_hashtags')
    expect(appliedMigrationIds(db)).toContain('001_m2_foundation')
    expect(appliedMigrationIds(db)).toContain('002_m25_view_analytics')
    expect(appliedMigrationIds(db)).toContain('004_ranked_feed_hashtags')

    const postCols = (db.prepare('PRAGMA table_info(posts)').all() as { name: string }[]).map((c) => c.name)
    expect(postCols).toEqual(expect.arrayContaining(['edited_at', 'media_path', 'media_mime', 'quote_of_post_id']))
    const commentCols = (db.prepare('PRAGMA table_info(comments)').all() as { name: string }[]).map((c) => c.name)
    expect(commentCols).toContain('edited_at')

    for (const table of [
      'hashtags',
      'post_hashtags',
      'mentions',
      'reposts',
      'bookmarks',
      'notifications',
      'conversations',
      'messages',
      'blocks',
      'mutes',
      'reports',
      'view_events',
      'post_stats_daily',
      'post_stats_lifetime',
      'etl_watermarks',
      'pipeline_runs',
      'analytics_event_dead_letters',
      'media',
      'user_interest',
      'ranked_feed_snapshots',
      'ranked_feed_items',
      'users_fts',
      'posts_fts',
      'hashtags_fts',
    ]) {
      const n = (
        db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type IN ('table','view') AND name = ?").get(table) as {
          n: number
        }
      ).n
      expect(n, table).toBe(1)
    }

    const fts = db.prepare("SELECT rowid FROM posts_fts WHERE posts_fts MATCH 'foreign'").all() as { rowid: number }[]
    expect(fts.map((r) => r.rowid)).toContain(1)

    const second = applyPendingMigrations(db)
    expect(second).toEqual([])

    db.close()
  })

  it('stampAllMigrations records ids without re-executing ALTER SQL', () => {
    const db = new Database(dbPath)
    db.pragma('foreign_keys = ON')
    db.exec(fs.readFileSync(path.join(ROOT, 'db/schema.sql'), 'utf8'))
    const stamped = stampAllMigrations(db)
    expect(stamped).toContain('001_m2_foundation')
    expect(applyPendingMigrations(db)).toEqual([])
    db.close()
  })
})

describe('db:reset and db:seed scripts', () => {
  it('db:reset creates a seeded Milestone 2 database', () => {
    const result = spawnSync('npx', ['tsx', 'scripts/db-reset.ts'], {
      cwd: ROOT,
      env: { ...process.env, DATABASE_PATH: dbPath },
      encoding: 'utf8',
    })
    expect(result.status, result.stderr + result.stdout).toBe(0)
    expect(result.stdout).toMatch(/users=10/)
    expect(result.stdout).toMatch(/posts=30/)

    const db = new Database(dbPath, { readonly: true })
    expect((db.prepare('SELECT COUNT(*) AS n FROM notifications').get() as { n: number }).n).toBeGreaterThan(0)
    expect((db.prepare('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n).toBe(3)
    expect(db.pragma('foreign_key_check')).toEqual([])
    db.close()
  })

  it('db:seed re-applies demo data on an existing file', () => {
    spawnSync('npx', ['tsx', 'scripts/db-reset.ts'], {
      cwd: ROOT,
      env: { ...process.env, DATABASE_PATH: dbPath },
      encoding: 'utf8',
    })
    const db = new Database(dbPath)
    db.prepare('DELETE FROM bookmarks').run()
    expect((db.prepare('SELECT COUNT(*) AS n FROM bookmarks').get() as { n: number }).n).toBe(0)
    db.close()

    const result = spawnSync('npx', ['tsx', 'scripts/db-seed.ts'], {
      cwd: ROOT,
      env: { ...process.env, DATABASE_PATH: dbPath },
      encoding: 'utf8',
    })
    expect(result.status, result.stderr + result.stdout).toBe(0)

    const check = new Database(dbPath, { readonly: true })
    expect((check.prepare('SELECT COUNT(*) AS n FROM bookmarks').get() as { n: number }).n).toBe(4)
    expect((check.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n).toBe(10)
    check.close()
  })
})
