import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

describe('schema introspect', () => {
  let tmpDir: string
  let dbPath: string
  let prevDbPath: string | undefined

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-media-schema-'))
    dbPath = path.join(tmpDir, 'test.db')
    prevDbPath = process.env.DATABASE_PATH
    process.env.DATABASE_PATH = dbPath

    const { closeDb } = await import('@/lib/db')
    closeDb()
  })

  afterEach(async () => {
    const { closeDb } = await import('@/lib/db')
    closeDb()
    if (prevDbPath === undefined) delete process.env.DATABASE_PATH
    else process.env.DATABASE_PATH = prevDbPath
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('lists tables, columns, indexes, and foreign keys from sqlite_master + PRAGMA', async () => {
    const { getDb } = await import('@/lib/db')
    getDb() // ensure schema applied
    const { introspectSchema } = await import('@/lib/schema-introspect')
    const snap = introspectSchema()

    const names = snap.tables.map((t) => t.name)
    expect(names).toContain('users')
    expect(names).toContain('posts')
    expect(names).toContain('follows')
    expect(names.some((n) => n.includes('fts'))).toBe(false)

    const users = snap.tables.find((t) => t.name === 'users')!
    expect(users.columns.map((c) => c.name)).toEqual(
      expect.arrayContaining(['id', 'username', 'password_hash', 'display_name']),
    )
    expect(users.columns.find((c) => c.name === 'id')?.pk).toBeGreaterThan(0)

    const posts = snap.tables.find((t) => t.name === 'posts')!
    expect(posts.foreignKeys.some((fk) => fk.table === 'users' && fk.from === 'author_id')).toBe(true)
    expect(posts.indexes.some((i) => i.name.includes('posts'))).toBe(true)

    expect(snap.edges.some((e) => e.fromTable === 'posts' && e.toTable === 'users')).toBe(true)
    expect(snap.masterSql).toContain('sqlite_master')
  })

  it('lesson catalog includes orchestration, ranked-feed and secure-reset', async () => {
    const { LESSONS, getLesson, lessonSlugs } = await import('@/lib/lessons')
    expect(lessonSlugs()).toEqual([
      'hashing',
      'jwts',
      'joins-feeds',
      'indexes-keyset',
      'cascades',
      'view-analytics',
      'oltp-olap-star',
      'python-dbt-pipeline',
      'orchestration',
      'ranked-feed',
      'secure-reset',
    ])
    expect(LESSONS).toHaveLength(11)
    expect(getLesson('hashing')?.tryIt[0]?.href).toBe('/signup')
    expect(getLesson('orchestration')?.tables).toContain('etl_watermarks')
    expect(getLesson('orchestration')?.tables).toContain('pipeline_runs')
    expect(getLesson('ranked-feed')?.tables).toContain('user_interest')
    expect(getLesson('secure-reset')?.tables).toContain('password_reset_tokens')
    expect(getLesson('missing')).toBeUndefined()
  })
})
