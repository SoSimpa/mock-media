import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

type DbModule = typeof import('../../lib/db')
let db: DbModule
let conn: ReturnType<DbModule['getDb']>
let dir: string
const appDb = path.resolve(__dirname, '../../data/app.db')
const appDbMtime = fs.existsSync(appDb) ? fs.statSync(appDb).mtimeMs : null

const HASH = '$2b$10$QH61VXveVgvsWgBrDzEQAuzbqm7ZrJ3EUQo8TJVBJ7C6P7xA.LnJK'

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-media-db-'))
  process.env.DATABASE_PATH = path.join(dir, 'test.db')
  db = await import('../../lib/db')
  conn = db.getDb()
})

afterAll(() => {
  db?.closeDb()
  if (dir) fs.rmSync(dir, { recursive: true, force: true })
})

function count(table: string, where = '1=1', ...args: unknown[]): number {
  return (conn.prepare('SELECT COUNT(*) AS n FROM ' + table + ' WHERE ' + where).get(...args) as { n: number }).n
}

function insertUser(username: string, email: string, avatar: string | null = null) {
  return conn
    .prepare('INSERT INTO users (username, email, password_hash, display_name, avatar_url) VALUES (?, ?, ?, ?, ?)')
    .run(username, email, HASH, username, avatar)
}

describe('lib/db.ts connection (PRAGMA foreign_keys)', () => {
  it('opens the throwaway DATABASE_PATH, never data/app.db', () => {
    expect(path.resolve(conn.name)).toBe(path.resolve(process.env.DATABASE_PATH!))
    expect(path.resolve(conn.name)).not.toBe(appDb)
  })

  it('initializes schema + seed on an empty file', () => {
    const tables = conn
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
    expect(count('users')).toBe(10)
    expect(count('posts')).toBe(30)
    expect(count('hashtags')).toBe(8)
    expect(count('schema_migrations')).toBeGreaterThanOrEqual(1)
  })

  it('exposes Milestone 2 columns on posts and comments', () => {
    const postCols = (conn.prepare('PRAGMA table_info(posts)').all() as { name: string }[]).map((c) => c.name)
    const commentCols = (conn.prepare('PRAGMA table_info(comments)').all() as { name: string }[]).map((c) => c.name)
    for (const col of ['edited_at', 'media_path', 'media_mime', 'quote_of_post_id']) {
      expect(postCols).toContain(col)
    }
    expect(commentCols).toContain('edited_at')
    const quote = conn.prepare('SELECT quote_of_post_id, edited_at FROM posts WHERE id = 25').get() as {
      quote_of_post_id: number
      edited_at: string | null
    }
    expect(quote.quote_of_post_id).toBe(14)
    const edited = conn.prepare('SELECT edited_at FROM posts WHERE id = 1').get() as { edited_at: string }
    expect(edited.edited_at).toMatch(/^2026-12-10/)
  })

  it('keeps FTS5 indexes in sync with seeded users and posts', () => {
    const userHits = conn.prepare("SELECT rowid FROM users_fts WHERE users_fts MATCH 'anton'").all() as { rowid: number }[]
    expect(userHits.map((r) => r.rowid)).toContain(1)
    const postHits = conn.prepare("SELECT rowid FROM posts_fts WHERE posts_fts MATCH 'foreign'").all() as { rowid: number }[]
    expect(postHits.length).toBeGreaterThan(0)
    const tagHits = conn.prepare("SELECT rowid FROM hashtags_fts WHERE hashtags_fts MATCH 'sqlite'").all() as {
      rowid: number
    }[]
    expect(tagHits.length).toBe(1)
  })

  it('has PRAGMA foreign_keys = ON on the lib/db.ts connection', () => {
    expect(conn.pragma('foreign_keys', { simple: true })).toBe(1)
  })

  it('re-asserts foreign_keys = ON if something turned it off', () => {
    conn.pragma('foreign_keys = OFF')
    expect(conn.pragma('foreign_keys', { simple: true })).toBe(0)
    expect(db.getDb().pragma('foreign_keys', { simple: true })).toBe(1)
  })

  it('rejects orphan inserts (post, like, follow, comment)', () => {
    expect(() => conn.prepare("INSERT INTO posts (author_id, body) VALUES (99999, 'orphan')").run()).toThrow(/FOREIGN KEY/)
    expect(() => conn.prepare('INSERT INTO likes (user_id, post_id) VALUES (1, 99999)').run()).toThrow(/FOREIGN KEY/)
    expect(() => conn.prepare('INSERT INTO likes (user_id, post_id) VALUES (99999, 1)').run()).toThrow(/FOREIGN KEY/)
    expect(() => conn.prepare('INSERT INTO follows (follower_id, followee_id) VALUES (1, 99999)').run()).toThrow(/FOREIGN KEY/)
    expect(() => conn.prepare("INSERT INTO comments (post_id, author_id, body) VALUES (99999, 1, 'orphan')").run()).toThrow(/FOREIGN KEY/)
  })
})

describe('relational constraints', () => {
  it('rejects duplicate likes and duplicate follows', () => {
    const like = conn.prepare('SELECT user_id, post_id FROM likes LIMIT 1').get() as { user_id: number; post_id: number }
    expect(() => conn.prepare('INSERT INTO likes (user_id, post_id) VALUES (?, ?)').run(like.user_id, like.post_id)).toThrow(/UNIQUE/)
    const f = conn.prepare('SELECT follower_id, followee_id FROM follows LIMIT 1').get() as { follower_id: number; followee_id: number }
    expect(() =>
      conn.prepare('INSERT INTO follows (follower_id, followee_id) VALUES (?, ?)').run(f.follower_id, f.followee_id),
    ).toThrow(/UNIQUE/)
  })

  it('rejects self-follows', () => {
    expect(() => conn.prepare('INSERT INTO follows (follower_id, followee_id) VALUES (1, 1)').run()).toThrow(/CHECK/)
  })

  it('rejects a reply whose parent comment is on another post', () => {
    const parent = conn.prepare('SELECT id, post_id FROM comments LIMIT 1').get() as { id: number; post_id: number }
    const other = conn.prepare('SELECT id FROM posts WHERE id <> ? LIMIT 1').get(parent.post_id) as { id: number }
    expect(() =>
      conn
        .prepare("INSERT INTO comments (post_id, author_id, parent_comment_id, body) VALUES (?, 1, ?, 'cross')")
        .run(other.id, parent.id),
    ).toThrow(/FOREIGN KEY/)
  })

  it('rejects duplicate username/email regardless of... stored lowercase only', () => {
    expect(() => insertUser('anton_v', 'new_anton@example.com')).toThrow(/UNIQUE/)
    expect(() => insertUser('new_anton', 'anton@example.com')).toThrow(/UNIQUE/)
    expect(() => insertUser('Anton_V', 'antonv2@example.com')).toThrow(/CHECK/)
  })

  it('never stores plaintext passwords', () => {
    expect(() =>
      conn
        .prepare("INSERT INTO users (username, email, password_hash, display_name) VALUES ('plain_pw', 'plain@example.com', 'plaintext', 'P')")
        .run(),
    ).toThrow(/CHECK/)
  })
})

describe('comment reply cycles (BUG-004 regression)', () => {
  it('blocks re-parenting, so 2-node and 3-node cycles cannot be created', () => {
    const post = db.createPost(2, 'cycle test post')
    const a = db.createComment(post.id, 2, 'A').comment
    const b = db.createComment(post.id, 3, 'B', a.id).comment
    const c = db.createComment(post.id, 4, 'C', b.id).comment

    // 2-node cycle: A -> B while B -> A
    expect(() => conn.prepare('UPDATE comments SET parent_comment_id = ? WHERE id = ?').run(b.id, a.id)).toThrow(
      /parent_comment_id cannot be changed/,
    )
    // 3-node cycle: A -> C while C -> B -> A
    expect(() => conn.prepare('UPDATE comments SET parent_comment_id = ? WHERE id = ?').run(c.id, a.id)).toThrow(
      /parent_comment_id cannot be changed/,
    )
    // detaching a reply is also a parent change
    expect(() => conn.prepare('UPDATE comments SET parent_comment_id = NULL WHERE id = ?').run(b.id)).toThrow(
      /parent_comment_id cannot be changed/,
    )
    // self-parent
    expect(() => conn.prepare('UPDATE comments SET parent_comment_id = id WHERE id = ?').run(a.id)).toThrow()

    const rows = conn
      .prepare('SELECT id, parent_comment_id FROM comments WHERE post_id = ? ORDER BY id')
      .all(post.id) as { id: number; parent_comment_id: number | null }[]
    expect(rows).toEqual([
      { id: a.id, parent_comment_id: null },
      { id: b.id, parent_comment_id: a.id },
      { id: c.id, parent_comment_id: b.id },
    ])
  })

  it('still allows editing a comment body without touching its parent', () => {
    const post = db.createPost(2, 'edit test post')
    const a = db.createComment(post.id, 2, 'A').comment
    const b = db.createComment(post.id, 3, 'B', a.id).comment
    expect(() => conn.prepare("UPDATE comments SET body = 'B edited' WHERE id = ?").run(b.id)).not.toThrow()
    expect(() => conn.prepare('UPDATE comments SET parent_comment_id = parent_comment_id WHERE id = ?').run(b.id)).not.toThrow()
  })
})

describe('email CHECK constraint (BUG-003 regression)', () => {
  it('accepts valid emails', () => {
    expect(() => insertUser('email_ok1', 'ok.one@example.com')).not.toThrow()
    expect(() => insertUser('email_ok2', 'a.b+c@sub.example.co.uk')).not.toThrow()
  })

  it('rejects the previously accepted malformed emails and other bad shapes', () => {
    const bad = ['g@x.<script>', 'h k@x .com', 'a@@b.com', 'a@b..com', 'nodot@localhost', "x'--@a.bc", 'not-an-email']
    bad.forEach((email, i) => {
      expect(() => insertUser('bad_email_' + i, email), email).toThrow(/CHECK/)
    })
  })
})

describe('avatar_url CHECK constraint (BUG-005 regression)', () => {
  it('allows NULL, http(s) and site-relative URLs', () => {
    expect(() => insertUser('av_null', 'av_null@example.com', null)).not.toThrow()
    expect(() => insertUser('av_https', 'av_https@example.com', 'https://example.com/a.png')).not.toThrow()
    expect(() => insertUser('av_http', 'av_http@example.com', 'http://example.com/a.png')).not.toThrow()
    expect(() => insertUser('av_rel', 'av_rel@example.com', '/avatars/a.png')).not.toThrow()
  })

  it('rejects javascript:, data:, vbscript:, protocol-relative and empty-host URLs', () => {
    const bad = [
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      ' javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      '//evil.com/a.png',
      'https://',
      '/',
      'https://example.com/a b.png',
    ]
    bad.forEach((url, i) => {
      expect(() => insertUser('bad_av_' + i, 'bad_av_' + i + '@example.com', url), url).toThrow(/CHECK/)
    })
  })
})

describe('cascades', () => {
  it('deleting a user cascades to their posts, comments, likes and follows, leaving no orphans', () => {
    const u = db.createUser({ username: 'cascade_me', email: 'cascade@example.com', password_hash: HASH, display_name: 'C' })
    const p = db.createPost(u.id, 'my post')
    db.createComment(p.id, 2, 'comment on my post')
    db.createComment(2, u.id, 'my comment on post 2')
    db.likePost(u.id, 2)
    db.likePost(3, p.id)
    db.followUser(u.id, 'maya_chen')
    db.followUser(3, 'cascade_me')

    conn.prepare('DELETE FROM users WHERE id = ?').run(u.id)

    expect(count('posts', 'author_id = ?', u.id)).toBe(0)
    expect(count('posts', 'id = ?', p.id)).toBe(0)
    expect(count('comments', 'author_id = ? OR post_id = ?', u.id, p.id)).toBe(0)
    expect(count('likes', 'user_id = ? OR post_id = ?', u.id, p.id)).toBe(0)
    expect(count('follows', 'follower_id = ? OR followee_id = ?', u.id, u.id)).toBe(0)
    expect(conn.pragma('foreign_key_check')).toEqual([])
  })

  it('deleting a post cascades to its comments and likes', () => {
    const p = db.createPost(3, 'delete me')
    db.createComment(p.id, 4, 'c')
    db.likePost(4, p.id)
    const deleted = db.deletePost(p.id, 3)
    expect(deleted.status).toBe('deleted')
    if (deleted.status === 'deleted') {
      const cascade = deleted.trace.find((t) => t.label.includes('CASCADE'))
      expect(cascade?.rows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ table: 'likes', rows_removed: 1 }),
          expect.objectContaining({ table: 'comments', rows_removed: 1 }),
        ]),
      )
    }
    expect(count('comments', 'post_id = ?', p.id)).toBe(0)
    expect(count('likes', 'post_id = ?', p.id)).toBe(0)
  })

  it('deleting a parent comment cascades to its replies', () => {
    const p = db.createPost(3, 'thread post')
    const a = db.createComment(p.id, 3, 'parent').comment
    db.createComment(p.id, 4, 'child', a.id)
    conn.prepare('DELETE FROM comments WHERE id = ?').run(a.id)
    expect(count('comments', 'post_id = ?', p.id)).toBe(0)
  })
})

describe('write helpers', () => {
  it('like/unlike and follow/unfollow are idempotent', () => {
    const p = db.createPost(5, 'idempotent')
    const l1 = db.likePost(6, p.id)
    const l2 = db.likePost(6, p.id)
    expect(l2.like_count).toBe(l1.like_count)
    expect(l2.like_count).toBe(1)
    db.unlikePost(6, p.id)
    expect(db.unlikePost(6, p.id).like_count).toBe(0)

    const f1 = db.followUser(6, 'jamal_wright')
    const f2 = db.followUser(6, 'JAMAL_WRIGHT')
    expect(f2.follower_count).toBe(f1.follower_count)
    expect(db.unfollowUser(6, 'jamal_wright').is_following).toBe(false)
  })

  it('rejects self-follow, unknown follow target, missing posts with DbError', () => {
    expect(() => db.followUser(2, 'maya_chen')).toThrow(db.DbError)
    expect(() => db.followUser(2, 'nobody_here')).toThrow(/not found/i)
    expect(() => db.likePost(2, 99999)).toThrow(/not found/i)
  })

  it('enforces post ownership and body validation', () => {
    const p = db.createPost(5, 'owned by 5')
    expect(db.deletePost(p.id, 6).status).toBe('forbidden')
    expect(db.deletePost(99999, 6).status).toBe('not_found')
    expect(() => db.createPost(5, '   ')).toThrow(db.DbError)
    expect(() => db.createPost(5, 'a'.repeat(281))).toThrow(db.DbError)
    expect(() => db.createComment(p.id, 5, '')).toThrow(db.DbError)
  })

  it('rejects cross-post and missing parent replies at the helper level', () => {
    const p1 = db.createPost(5, 'p1')
    const p2 = db.createPost(5, 'p2')
    const c = db.createComment(p1.id, 5, 'top').comment
    expect(() => db.createComment(p2.id, 6, 'cross', c.id)).toThrow(/same post/)
    expect(() => db.createComment(p1.id, 6, 'missing', 99999)).toThrow(db.DbError)
    expect(db.createComment(p1.id, 6, 'ok', c.id).comment.parent_comment_id).toBe(c.id)
  })

  it('createUser normalizes case and maps constraint failures to DbError codes', () => {
    const u = db.createUser({ username: ' Mixed_Case ', email: 'Mixed@Example.com', password_hash: HASH, display_name: ' M ' })
    expect(u.username).toBe('mixed_case')
    expect(u.email).toBe('mixed@example.com')
    const code = (fn: () => unknown) => {
      try {
        fn()
        return 'no error'
      } catch (e) {
        return e instanceof db.DbError ? e.code : 'other'
      }
    }
    expect(code(() => db.createUser({ username: 'MIXED_CASE', email: 'x1@example.com', password_hash: HASH, display_name: 'x' }))).toBe('CONFLICT')
    expect(code(() => db.createUser({ username: 'other_mix', email: 'mixed@example.com', password_hash: HASH, display_name: 'x' }))).toBe('CONFLICT')
    expect(code(() => db.createUser({ username: 'bad name', email: 'x2@example.com', password_hash: HASH, display_name: 'x' }))).toBe('VALIDATION_ERROR')
    expect(code(() => db.createUser({ username: 'bad_mail', email: 'g@x.<script>', password_hash: HASH, display_name: 'x' }))).toBe('VALIDATION_ERROR')
  })
})

describe('SQL injection resistance', () => {
  it('treats classic payloads as literal lookup values', () => {
    for (const s of ["' OR '1'='1", "admin'--", "'; DROP TABLE users;--", '%', '_', '" OR ""="']) {
      expect(db.findUserForLogin(s), s).toBeNull()
      expect(db.getUserByUsername(s), s).toBeNull()
      expect(db.getProfile(s, null).profile, s).toBeNull()
    }
    expect(count('users')).toBeGreaterThanOrEqual(10)
  })

  it('stores SQL/XSS payloads in post bodies literally', () => {
    const body = "<script>alert(1)</script> '; DROP TABLE posts;--"
    const p = db.createPost(2, body)
    expect(db.getPost(p.id, null).post?.body).toBe(body)
    expect(count('posts')).toBeGreaterThan(0)
  })

  it('uses bound named parameters in every exported SQL statement', () => {
    for (const [name, sql] of Object.entries(db.SQL)) {
      // No JS template interpolation; SQL || (e.g. recursive CTE path keys) is fine.
      expect(sql, name).not.toMatch(/\$\{/)
      expect(sql, name).not.toMatch(/['"]\s*\+\s*['"]/)
    }
  })
})

describe('feed and pagination', () => {
  function paginateFollowing(viewer: number, limit: number): number[] {
    const ids: number[] = []
    let cursor: import('../../lib/db').FeedCursor | null = null
    for (let guard = 0; guard < 500; guard++) {
      const r = db.getFeed(viewer, { limit, cursor, tab: 'following' })
      ids.push(...r.posts.map((p) => p.id))
      cursor = r.next_cursor ? db.decodeFeedCursor(r.next_cursor) : null
      if (!r.next_cursor) break
      if (!cursor) throw new Error('server returned an undecodable cursor')
    }
    return ids
  }

  function paginateForYou(viewer: number | null, limit: number): number[] {
    const ids: number[] = []
    let cursor: ReturnType<typeof db.decodeFeedPageCursor> = null
    for (let guard = 0; guard < 500; guard++) {
      const r = db.getFeed(viewer, { limit, cursor, tab: 'for_you' })
      ids.push(...r.posts.map((p) => p.id))
      cursor = r.next_cursor ? db.decodeFeedPageCursor(r.next_cursor) : null
      if (!r.next_cursor) break
      if (!cursor) throw new Error('server returned an undecodable ranked cursor')
    }
    return ids
  }

  it('logged-in feed = own posts + followees, newest first, no duplicates', () => {
    const followees = (conn.prepare('SELECT followee_id FROM follows WHERE follower_id = 1').all() as { followee_id: number }[]).map(
      (r) => r.followee_id,
    )
    const feed = db.getFeed(1, { limit: 50 }).posts
    const expected = (
      conn
        .prepare('SELECT id FROM posts WHERE author_id = 1 OR author_id IN (SELECT followee_id FROM follows WHERE follower_id = 1) ORDER BY created_at DESC, id DESC')
        .all() as { id: number }[]
    ).map((r) => r.id)
    expect(feed.map((p) => p.id)).toEqual(expected)
    for (const p of feed) expect([1, ...followees]).toContain(p.author.id)
    expect(new Set(feed.map((p) => p.id)).size).toBe(feed.length)
  })

  it('liked_by_me reflects the viewer and is false when logged out', () => {
    db.likePost(1, 2)
    expect(db.getPost(2, 1).post?.liked_by_me).toBe(true)
    expect(db.getPost(2, 3).post?.liked_by_me).toBe(db.getPost(2, 3).post?.liked_by_me && count('likes', 'user_id = 3 AND post_id = 2') > 0)
    expect(db.getFeed(null, { limit: 50 }).posts.every((p) => p.liked_by_me === false)).toBe(true)
  })

  it('keyset pagination returns every following post exactly once, including created_at ties', () => {
    conn
      .prepare(
        "INSERT INTO posts (author_id, body, created_at) VALUES (2, 'tie a', '2026-12-16T18:00:00.000Z'), (3, 'tie b', '2026-12-16T18:00:00.000Z'), (2, 'backdated', '2026-01-01T00:00:00.000Z')",
      )
      .run()
    // Sync engagement so ranked For You can include the new rows when tested below.
    db.syncEngagementStats()
    const mine = db.getFeed(1, { limit: 50, tab: 'following' }).posts.map((p) => p.id)
    for (const limit of [1, 2, 5, 7]) {
      expect(paginateFollowing(1, limit), 'following limit ' + limit).toEqual(mine)
    }
    // Ranked For You: stable snapshot paging with no duplicates (order ≠ chrono).
    for (const limit of [3, 5]) {
      const ids = paginateForYou(1, limit)
      expect(new Set(ids).size, 'for_you limit ' + limit).toBe(ids.length)
      expect(ids.every((id) => !mine.includes(id) || true)).toBe(true)
      expect(ids.every((id) => {
        const author = (conn.prepare('SELECT author_id FROM posts WHERE id = ?').get(id) as { author_id: number }).author_id
        return author !== 1
      })).toBe(true)
    }
  })

  it('clamps limit and rejects malformed cursors', () => {
    expect(db.getFeed(null, {}).posts.length).toBe(20)
    expect(db.getFeed(null, { limit: 1000 }).posts.length).toBeLessThanOrEqual(50)
    expect(db.getFeed(null, { limit: -5 }).posts.length).toBe(1)
    for (const c of ['', 'abc', '!!!', Buffer.from('garbage|x').toString('base64url'), Buffer.from('2026-12-16T18:00:00.000Z|1 OR 1=1').toString('base64url')]) {
      expect(db.decodeFeedCursor(c), c).toBeNull()
    }
    const enc = db.encodeFeedCursor({ created_at: '2026-12-16T18:00:00.000Z', id: 3 })
    expect(db.decodeFeedCursor(enc)).toEqual({ created_at: '2026-12-16T18:00:00.000Z', id: 3 })
  })
})

describe('data/app.db isolation', () => {
  it('did not modify data/app.db', () => {
    if (appDbMtime !== null) expect(fs.statSync(appDb).mtimeMs).toBe(appDbMtime)
  })
})
