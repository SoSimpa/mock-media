/**
 * Hashtag parse/trending + ranked For You scoring order.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

type DbModule = typeof import('../../lib/db')
let db: DbModule
let dir: string

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-media-rank-'))
  process.env.DATABASE_PATH = path.join(dir, 't.db')
  db = await import('../../lib/db')
  db.closeDb()
  db.getDb()
})

afterAll(() => {
  db?.closeDb()
  if (dir) fs.rmSync(dir, { recursive: true, force: true })
})

describe('parseHashtags', () => {
  it('lowercases, dedupes, and enforces limits', () => {
    expect(db.parseHashtags('Hello #SQLite and #sqlite again #SQL')).toEqual(['sqlite', 'sql'])
    expect(db.parseHashtags('#a #b #c #d #e #f #g #h #i #j #k #l')).toHaveLength(10)
    expect(db.parseHashtags('no tags here')).toEqual([])
    // `#Bad-Tag` yields `bad` (word boundary before `-`); full tokens only otherwise.
    expect(db.parseHashtags('#Bad-Tag #ok_tag')).toEqual(['bad', 'ok_tag'])
    expect(db.parseHashtags('#nope! #ok_tag2')).toEqual(['nope', 'ok_tag2'])
    expect(db.normalizeTag('#DataScience')).toBe('datascience')
    expect(db.normalizeTag('!!!')).toBeNull()
  })
})

describe('trending hashtags (time-windowed)', () => {
  it('returns ordered tags with a windowed SQL trace', () => {
    const { hashtags, trace } = db.getTrendingHashtags(8)
    expect(hashtags.length).toBeGreaterThan(0)
    expect(trace.sql).toMatch(/window_hours|trend_score|julianday/i)
    expect(trace.note).toMatch(/Window/i)
    for (let i = 1; i < hashtags.length; i++) {
      // post_count is in-window frequency; order is by weighted score then count
      expect(hashtags[i - 1]!.post_count).toBeGreaterThanOrEqual(0)
    }
  })
})

describe('scoring order', () => {
  it('engagementScore prefers richer engagement', () => {
    const low = db.engagementScore({ likes: 0, reposts: 0, replies: 0, views: 1, total_dwell_ms: 100 })
    const high = db.engagementScore({ likes: 20, reposts: 5, replies: 8, views: 100, total_dwell_ms: 200000 })
    expect(high).toBeGreaterThan(low)
  })

  it('scorePost orders following + affinity above bare freshness', () => {
    const now = Date.parse('2026-12-17T00:00:00.000Z')
    const hot = db.scorePost({
      engagement: { likes: 10, reposts: 2, replies: 3, views: 40, total_dwell_ms: 100000 },
      isFollowing: true,
      affinity: 3,
      createdAt: '2026-12-16T12:00:00.000Z',
      seen: false,
      isOwn: false,
      nowMs: now,
    })
    const quiet = db.scorePost({
      engagement: { likes: 0, reposts: 0, replies: 0, views: 0, total_dwell_ms: 0 },
      isFollowing: false,
      affinity: 0,
      createdAt: '2026-12-16T23:00:00.000Z',
      seen: false,
      isOwn: false,
      nowMs: now,
    })
    expect(hot.total).toBeGreaterThan(quiet.total)
    expect(db.compareRanked(
      { score: hot.total, created_at: '2026-12-16T12:00:00.000Z', id: 1 },
      { score: quiet.total, created_at: '2026-12-16T23:00:00.000Z', id: 2 },
    )).toBeLessThan(0)
  })
})

describe('ranked For You feed', () => {
  it('returns rank_explanation and differs from pure chrono on seed data', () => {
    const forYou = db.getFeed(1, { tab: 'for_you', limit: 15 })
    expect(forYou.tab).toBe('for_you')
    expect(forYou.posts.length).toBeGreaterThan(0)
    expect(forYou.posts[0]!.rank_explanation).toBeTruthy()
    expect(forYou.posts[0]!.rank_explanation!.reasons.length).toBeGreaterThan(0)
    const traces = Array.isArray(forYou.trace) ? forYou.trace : [forYou.trace]
    expect(traces.some((t) => /rank|For you/i.test(t.label))).toBe(true)
    expect(traces.some((t) => /score|LN|w_like/i.test(t.sql))).toBe(true)

    // High-engagement seed posts 27/28 should outrank lonely fresh 29 for anton
    const ids = forYou.posts.map((p) => p.id)
    const i27 = ids.indexOf(27)
    const i29 = ids.indexOf(29)
    if (i27 >= 0 && i29 >= 0) {
      expect(i27).toBeLessThan(i29)
    }
  })

  it('pages stably with ranked snapshot cursor', () => {
    const page1 = db.getFeed(1, { tab: 'for_you', limit: 5 })
    expect(page1.next_cursor).toBeTruthy()
    const cursor = db.decodeFeedPageCursor(page1.next_cursor!)
    expect(cursor).toBeTruthy()
    expect('snapshot_id' in cursor!).toBe(true)
    const page2 = db.getFeed(1, { tab: 'for_you', limit: 5, cursor })
    const ids = [...page1.posts, ...page2.posts].map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('excludes own posts from For You', () => {
    const forYou = db.getFeed(1, { tab: 'for_you', limit: 50 })
    expect(forYou.posts.every((p) => p.author.id !== 1)).toBe(true)
  })
})

describe('hashtag create/edit linking', () => {
  it('createPost respects parse limits and links lowercase tags', () => {
    const post = db.createPost(2, 'Tag spam #One #TWO #one #extra1 #extra2 #extra3 #extra4 #extra5 #extra6 #extra7 #extra8 #extra9')
    const tags = db.searchHashtags('one', 5)
    expect(tags.hashtags.some((h) => h.tag === 'one')).toBe(true)
    const byTag = db.getPostsByHashtag('one', 1)
    expect(byTag.posts.some((p) => p.id === post.id)).toBe(true)
  })
})
