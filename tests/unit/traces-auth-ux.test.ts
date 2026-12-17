/**
 * Milestone 2: real mutation traces, rate limits, session-expired auth,
 * and safe local users-table helpers.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SignJWT } from 'jose'

const root = path.resolve(__dirname, '../..')

type DbModule = typeof import('../../lib/db')
let db: DbModule
let dir: string

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-media-traces-'))
  process.env.DATABASE_PATH = path.join(dir, 't.db')
  db = await import('../../lib/db')
  db.closeDb()
  db.getDb()
})

afterAll(() => {
  db?.closeDb()
  if (dir) fs.rmSync(dir, { recursive: true, force: true })
})

describe('mutation traces + recursive CTE (lib/db)', () => {
  it('deletePost trace reports actual CASCADE likes/comments counts', () => {
    const p = db.createPost(1, 'to delete')
    db.createComment(p.id, 2, 'c1')
    db.createComment(p.id, 3, 'c2')
    db.likePost(2, p.id)
    db.likePost(3, p.id)
    db.likePost(4, p.id)

    const result = db.deletePost(p.id, 1)
    expect(result.status).toBe('deleted')
    if (result.status !== 'deleted') return
    expect(result.trace.some((t) => t.sql.includes('DELETE FROM posts'))).toBe(true)
    const cascade = result.trace.find((t) => /CASCADE/i.test(t.label))
    expect(cascade).toBeTruthy()
    expect(cascade!.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ table: 'posts', rows_removed: 1 }),
        expect.objectContaining({ table: 'likes', rows_removed: 3 }),
        expect.objectContaining({ table: 'comments', rows_removed: 2 }),
      ]),
    )
    expect(cascade!.note).not.toMatch(/reconstructed|illustrative/i)
  })

  it('createComment returns insert + recursive CTE thread traces', () => {
    const p = db.createPost(1, 'thread')
    const parent = db.createComment(p.id, 1, 'root')
    expect(parent.trace[0].sql).toMatch(/INSERT INTO comments/)
    expect(parent.trace.some((t) => /WITH RECURSIVE/i.test(t.sql))).toBe(true)

    const reply = db.createComment(p.id, 2, 'child', parent.comment.id)
    expect(reply.comment.parent_comment_id).toBe(parent.comment.id)
    const thread = reply.trace.find((t) => /RECURSIVE/i.test(t.sql))
    expect(thread).toBeTruthy()
    expect(thread!.rows.some((r) => r.depth === 1 && r.id === reply.comment.id)).toBe(true)
  })

  it('getComments uses recursive CTE and orders parents before replies', () => {
    const p = db.createPost(1, 'order')
    const a = db.createComment(p.id, 1, 'A').comment
    const b = db.createComment(p.id, 2, 'B', a.id).comment
    const c = db.createComment(p.id, 3, 'C').comment
    const { comments, trace } = db.getComments(p.id)
    expect(trace.sql).toMatch(/WITH RECURSIVE/)
    expect(comments.map((x) => x.id)).toEqual([a.id, b.id, c.id])
    expect(trace.rows.map((r) => r.depth)).toEqual([0, 1, 0])
  })

  it('like/unlike and follow/unfollow return the INSERT/DELETE SQL that ran', () => {
    const p = db.createPost(1, 'like me')
    const liked = db.likePost(2, p.id)
    expect(liked.trace[0].sql).toMatch(/INSERT INTO likes/)
    expect(liked.trace[0].rows[0].changes).toBe(1)
    const likedAgain = db.likePost(2, p.id)
    expect(likedAgain.trace[0].rows[0].changes).toBe(0)

    const unliked = db.unlikePost(2, p.id)
    expect(unliked.trace[0].sql).toMatch(/DELETE FROM likes/)

    const followed = db.followUser(2, 'anton_v')
    expect(followed.trace[0].sql).toMatch(/INSERT INTO follows/)
    const unfollowed = db.unfollowUser(2, 'anton_v')
    expect(unfollowed.trace[0].sql).toMatch(/DELETE FROM follows/)
  })

  it('inspectOwnUserRow returns only that user; unavailable note has no rows', () => {
    const own = db.inspectOwnUserRow(1)
    expect(own.rows).toHaveLength(1)
    expect(own.rows[0].id).toBe(1)
    expect(own.rows[0]).toHaveProperty('password_hash')
    const gated = db.usersTableUnavailableTrace()
    expect(gated.rows).toHaveLength(0)
    expect(gated.note).toMatch(/DEBUG_ENDPOINTS/)
  })
})

describe('in-memory rate limit', () => {
  beforeEach(async () => {
    const { resetRateLimits } = await import('../../lib/rate-limit')
    resetRateLimits()
  })

  it('allows up to the limit then blocks', async () => {
    const { checkRateLimit } = await import('../../lib/rate-limit')
    const key = 'test-rl:' + Date.now()
    for (let i = 0; i < 3; i++) {
      expect(checkRateLimit(key, 3, 60_000).allowed).toBe(true)
    }
    const blocked = checkRateLimit(key, 3, 60_000)
    expect(blocked.allowed).toBe(false)
    if (!blocked.allowed) expect(blocked.retryAfterSec).toBeGreaterThan(0)
  })
})

describe('requireAuth session-expired message', () => {
  const savedSecret = process.env.JWT_SECRET

  beforeEach(() => {
    process.env.JWT_SECRET = 'a'.repeat(48)
  })
  afterEach(() => {
    if (savedSecret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = savedSecret
  })

  it('returns the clear expired message for an expired JWT', async () => {
    const { requireAuth } = await import('../../app/api/_lib/http')
    const now = Math.floor(Date.now() / 1000)
    const token = await new SignJWT({ username: 'anton_v' })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject('1')
      .setIssuer('mock-media')
      .setIssuedAt(now - 7200)
      .setExpirationTime(now - 3600)
      .sign(new TextEncoder().encode(process.env.JWT_SECRET))
    const req = new Request('http://127.0.0.1/api/posts', {
      headers: { cookie: 'ms_token=' + token },
    })
    const result = await requireAuth(req)
    expect('error' in result).toBe(true)
    if (!('error' in result)) return
    const body = await result.error.json()
    expect(result.error.status).toBe(401)
    expect(body.error.message).toMatch(/session has expired/i)
    expect(body.error.message).toMatch(/log in again/i)
  })
})

describe('ui-traces has no reconstructed/illustrative write labels', () => {
  it('exports only thread helpers (no deletePostTraces / replyTraces)', async () => {
    const mod = await import('../../lib/ui-traces')
    expect(mod).not.toHaveProperty('deletePostTraces')
    expect(mod).not.toHaveProperty('replyTraces')
    expect(typeof mod.buildThreads).toBe('function')
    const src = fs.readFileSync(path.join(root, 'lib/ui-traces.ts'), 'utf8')
    expect(src).not.toMatch(/reconstructed|illustrative/i)
  })
})
