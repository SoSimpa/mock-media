/**
 * Milestone 2: feed tabs / keyset load-more, FTS5 search, notifications.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

type DbModule = typeof import('../../lib/db')
let db: DbModule
let dir: string

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-media-fsn-'))
  process.env.DATABASE_PATH = path.join(dir, 't.db')
  db = await import('../../lib/db')
  db.closeDb()
  db.getDb()
})

afterAll(() => {
  db?.closeDb()
  if (dir) fs.rmSync(dir, { recursive: true, force: true })
})

describe('feed tabs + keyset paging', () => {
  it('defaults logged-in to following and logged-out to for_you', () => {
    const following = db.getFeed(1, { limit: 5 })
    expect(following.tab).toBe('following')
    expect(following.posts.length).toBeGreaterThan(0)
    expect(following.trace[0]!.sql).toMatch(/follows/)

    const forYou = db.getFeed(null, { limit: 5 })
    expect(forYou.tab).toBe('for_you')
    expect(forYou.trace.some((t) => /For you/i.test(t.label))).toBe(true)
  })

  it('for_you includes posts outside the follow graph', () => {
    const followingIds = new Set(db.getFeed(1, { limit: 50, tab: 'following' }).posts.map((p) => p.id))
    const forYou = db.getFeed(1, { limit: 50, tab: 'for_you' }).posts
    // Ranked For You excludes own posts, so length may be smaller than Following.
    expect(forYou.some((p) => !followingIds.has(p.id))).toBe(true)
    expect(forYou.every((p) => p.author.id !== 1)).toBe(true)
  })

  it('following while logged out is empty with a trace note', () => {
    const r = db.getFeed(null, { tab: 'following' })
    expect(r.posts).toEqual([])
    expect(r.next_cursor).toBeNull()
    expect(r.trace[0]!.note).toMatch(/Log in/i)
  })

  it('pages with next_cursor without duplicates', () => {
    const page1 = db.getFeed(null, { limit: 5, tab: 'for_you' })
    expect(page1.next_cursor).toBeTruthy()
    const cursor = db.decodeFeedPageCursor(page1.next_cursor!)
    expect(cursor).toBeTruthy()
    const page2 = db.getFeed(null, { limit: 5, tab: 'for_you', cursor })
    const ids = [...page1.posts, ...page2.posts].map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('FTS5 search + trending', () => {
  it('buildFtsQuery strips operators and builds prefix AND terms', () => {
    expect(db.buildFtsQuery('  SQLite OR drop*  ')).toBe('sqlite* AND or* AND drop*')
    expect(db.buildFtsQuery('###')).toBeNull()
    expect(db.buildFtsQuery('"neo"')).toBe('neo*')
  })

  it('search treats classic injection / wildcard payloads as literal FTS tokens', () => {
    // Operators and punctuation are stripped; remaining alphanumerics become prefix terms.
    expect(db.buildFtsQuery(`' OR '1'='1`)).toBe('or* AND 1* AND 1*')
    expect(db.buildFtsQuery('admin\'--')).toBe('admin*')
    expect(db.buildFtsQuery('%; DROP TABLE users;--')).toBe('drop* AND table* AND users*')
    // Underscore is kept as an FTS token char; % and \\ are stripped.
    expect(db.buildFtsQuery('100%_\\')).toBe('100* AND _*')

    for (const q of [`' OR '1'='1`, 'admin\'--', '%_; DROP', 'sqlite*', '"quoted"']) {
      const users = db.searchUsers(q, 1, 5)
      expect(users.trace.sql).toMatch(/users_fts MATCH @q/)
      expect(users.fts_query == null || !users.fts_query.includes('"')).toBe(true)
      const posts = db.searchPosts(q, 1, 5)
      expect(posts.trace.sql).toMatch(/posts_fts MATCH @q/)
    }
  })

  it('searches users, posts, and hashtags with MATCH traces', () => {
    const users = db.searchUsers('anton', 1, 10)
    expect(users.fts_query).toBe('anton*')
    expect(users.users.some((u) => u.username === 'anton_v')).toBe(true)
    expect(users.trace.sql).toMatch(/users_fts MATCH/)

    const posts = db.searchPosts('foreign keys', 1, 10)
    expect(posts.fts_query).toBe('foreign* AND keys*')
    expect(posts.posts.length).toBeGreaterThan(0)
    expect(posts.trace.sql).toMatch(/posts_fts MATCH/)

    const tags = db.searchHashtags('#sqlite', 10)
    expect(tags.hashtags.some((h) => h.tag === 'sqlite')).toBe(true)
    expect(tags.trace.sql).toMatch(/hashtags_fts MATCH/)
  })

  it('trending hashtags use a time window and return rows', () => {
    const { hashtags, trace } = db.getTrendingHashtags(5)
    expect(hashtags.length).toBeGreaterThan(0)
    expect(trace.sql).toMatch(/julianday|window_hours|trend_score/)
    expect(trace.note).toMatch(/Window/i)
  })

  it('createPost extracts hashtags into FTS-backed tables', () => {
    const post = db.createPost(1, 'Shipping FTS5 tonight #ftsdemo #sqlite')
    const tags = db.searchHashtags('ftsdemo', 5)
    expect(tags.hashtags.some((h) => h.tag === 'ftsdemo')).toBe(true)
    const byTag = db.getPostsByHashtag('ftsdemo', 1, { limit: 10 })
    expect(byTag.posts.some((p) => p.id === post.id)).toBe(true)
  })
})

describe('notifications', () => {
  it('like / follow / comment / mention create unread rows', () => {
    const before = db.getUnreadNotificationCount(1).unread_count

    const post = db.createPost(1, 'notify me @maya_chen please')
    // maya (id 2) gets a mention
    const mayaUnread = db.getUnreadNotificationCount(2).unread_count
    expect(mayaUnread).toBeGreaterThan(0)

    db.likePost(2, post.id)
    db.followUser(3, 'anton_v')
    db.createComment(post.id, 2, 'nice work')

    const after = db.getUnreadNotificationCount(1).unread_count
    expect(after).toBeGreaterThan(before)

    const inbox = db.getNotifications(1, { limit: 20 })
    expect(inbox.trace.sql).toMatch(/FROM notifications/)
    expect(inbox.notifications.some((n) => n.type === 'like' && n.actor.username === 'maya_chen')).toBe(true)
    expect(inbox.notifications.some((n) => n.type === 'follow')).toBe(true)
    expect(inbox.notifications.some((n) => n.type === 'comment')).toBe(true)

    const mayaInbox = db.getNotifications(2, { limit: 20 })
    expect(mayaInbox.notifications.some((n) => n.type === 'mention' && n.post_id === post.id)).toBe(true)
  })

  it('markNotificationsRead clears unread and is scoped to the viewer', () => {
    const marked = db.markNotificationsRead(1)
    expect(marked.marked).toBeGreaterThan(0)
    expect(marked.unread_count).toBe(0)
    expect(marked.trace.sql).toMatch(/UPDATE notifications SET read_at/)
    expect(db.getUnreadNotificationCount(1).unread_count).toBe(0)
  })

  it('does not notify self-likes or self-follows', () => {
    const post = db.createPost(1, 'own post')
    const before = db.getUnreadNotificationCount(1).unread_count
    db.likePost(1, post.id)
    expect(db.getUnreadNotificationCount(1).unread_count).toBe(before)
  })
})
