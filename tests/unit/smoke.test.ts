import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(__dirname, '../..')

describe('QA smoke: toolchain', () => {
  it('runs TypeScript tests under Vitest', () => {
    expect(1 + 1).toBe(2)
  })

  it('has the locked stack dependencies installed (bcryptjs, better-sqlite3, jose)', async () => {
    const bcrypt = await import('bcryptjs')
    const Database = (await import('better-sqlite3')).default
    const jose = await import('jose')
    expect(typeof bcrypt.hashSync).toBe('function')
    expect(typeof Database).toBe('function')
    expect(typeof jose.SignJWT).toBe('function')
  })
})

describe('QA smoke: database files', () => {
  it('db/schema.sql exists and applies cleanly to an in-memory SQLite DB', async () => {
    const schemaPath = path.join(root, 'db/schema.sql')
    expect(fs.existsSync(schemaPath)).toBe(true)
    const Database = (await import('better-sqlite3')).default
    const db = new Database(':memory:')
    db.exec(fs.readFileSync(schemaPath, 'utf8'))
    const tables = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '%_fts%' ORDER BY name",
      )
      .all()
      .map((r) => (r as { name: string }).name)
    expect(tables).toEqual([
      'analytics_event_dead_letters',
      'blocks',
      'bookmarks',
      'comments',
      'conversations',
      'email_outbox',
      'etl_watermarks',
      'follows',
      'hashtags',
      'likes',
      'media',
      'mentions',
      'messages',
      'mutes',
      'notifications',
      'password_reset_tokens',
      'pipeline_runs',
      'post_hashtags',
      'post_stats_daily',
      'post_stats_lifetime',
      'posts',
      'ranked_feed_items',
      'ranked_feed_snapshots',
      'reports',
      'reposts',
      'schema_migrations',
      'user_interest',
      'user_settings',
      'users',
      'view_events',
    ])
    expect(
      (
        db
          .prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('users_fts','posts_fts','hashtags_fts')")
          .get() as { n: number }
      ).n,
    ).toBe(3)
    db.close()
  })
})
