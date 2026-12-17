/**
 * Milestone 2: direct messages + block/mute/report — real SQL traces.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

type DbModule = typeof import('../../lib/db')
let db: DbModule
let dir: string

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-media-dm-'))
  process.env.DATABASE_PATH = path.join(dir, 't.db')
  db = await import('../../lib/db')
  db.closeDb()
  db.getDb()
})

afterAll(() => {
  db?.closeDb()
  if (dir) fs.rmSync(dir, { recursive: true, force: true })
})

describe('direct messages', () => {
  it('lists seeded anton↔maya conversation with real SQL trace', () => {
    const { conversations, trace } = db.listConversations(1)
    expect(conversations.length).toBeGreaterThanOrEqual(1)
    const withMaya = conversations.find((c) => c.other_user.username === 'maya_chen')
    expect(withMaya).toBeTruthy()
    expect(withMaya!.last_body).toMatch(/keyset/i)
    expect(withMaya!.unread_count).toBeGreaterThanOrEqual(0)
    expect(trace.sql).toMatch(/FROM conversations/i)
    expect(trace.rows.length).toBeGreaterThan(0)
    expect(trace.note).toMatch(/no websocket/i)
  })

  it('sends a message with INSERT + touch traces and creates notification', () => {
    const opened = db.openConversation(1, 'priya_shah')
    expect(opened.conversation.other_user.username).toBe('priya_shah')
    expect(opened.trace[0]!.sql.length).toBeGreaterThan(20)

    const sent = db.sendMessage(1, opened.conversation.id, 'Hello from unit test')
    expect(sent.message.body).toBe('Hello from unit test')
    expect(sent.message.sender_id).toBe(1)
    expect(sent.trace.some((t) => /INSERT INTO messages/i.test(t.sql))).toBe(true)
    expect(sent.trace.some((t) => /UPDATE conversations SET updated_at/i.test(t.sql))).toBe(true)

    const unread = db.getUnreadNotificationCount(opened.conversation.other_user.id)
    expect(unread.unread_count).toBeGreaterThan(0)
  })

  it('getMessages marks inbound unread and returns chronological order', () => {
    const opened = db.openConversation(5, 'anton_v') // jamal_wright → anton
    db.sendMessage(1, opened.conversation.id, 'Anton reply for read-mark test')
    const page = db.getMessages(5, opened.conversation.id, { limit: 20 })
    expect(page.messages.every((m, i, arr) => i === 0 || m.created_at >= arr[i - 1]!.created_at)).toBe(true)
    expect(page.trace.some((t) => /UPDATE messages SET read_at/i.test(t.sql))).toBe(true)
    expect(page.marked_read).toBeGreaterThanOrEqual(1)
  })

  it('rejects self-DM and empty body', () => {
    expect(() => db.openConversation(1, 'anton_v')).toThrow(/yourself/i)
    const { conversations } = db.listConversations(1)
    const id = conversations[0]!.id
    expect(() => db.sendMessage(1, id, '   ')).toThrow(/1-2000/)
  })
})

describe('block / mute / report', () => {
  it('block hides author from feed and refuses DMs/follows; unblock restores', () => {
    // anton (1) blocks maya (2)
    const blocked = db.blockUser(1, 'maya_chen')
    expect(blocked.is_blocked_by_me).toBe(true)
    expect(blocked.trace[0]!.sql).toMatch(/INSERT INTO blocks/i)
    expect(blocked.trace.some((t) => /DELETE FROM follows/i.test(t.sql))).toBe(true)

    const feed = db.getFeed(1, { tab: 'for_you', limit: 50 })
    expect(feed.posts.every((p) => p.author.username !== 'maya_chen')).toBe(true)
    expect(feed.trace.some((t) => /blocks/i.test(t.sql))).toBe(true)

    expect(() => db.openConversation(1, 'maya_chen')).toThrow(/block/i)
    expect(() => db.followUser(1, 'maya_chen')).toThrow(/block/i)

    const profile = db.getProfile('maya_chen', 1)
    expect(profile.profile?.is_blocked_by_me).toBe(true)
    expect(profile.profile?.is_following).toBe(false)

    const posts = db.getUserPosts('maya_chen', 1)
    expect(posts.posts).toHaveLength(0)

    const unblocked = db.unblockUser(1, 'maya_chen')
    expect(unblocked.is_blocked_by_me).toBe(false)
    expect(unblocked.trace[0]!.sql).toMatch(/DELETE FROM blocks/i)
  })

  it('mute filters feed but keeps profile posts and allows DMs', () => {
    const muted = db.muteUser(1, 'leo_park')
    expect(muted.is_muted_by_me).toBe(true)
    expect(muted.trace[0]!.sql).toMatch(/INSERT INTO mutes/i)

    const feed = db.getFeed(1, { tab: 'for_you', limit: 50 })
    expect(feed.posts.every((p) => p.author.username !== 'leo_park')).toBe(true)
    expect(feed.trace.some((t) => /mutes/i.test(t.sql))).toBe(true)

    const posts = db.getUserPosts('leo_park', 1)
    // Mute alone should not wipe the profile timeline.
    expect(posts.posts.length).toBeGreaterThan(0)

    const dm = db.openConversation(1, 'leo_park')
    expect(dm.conversation.other_user.username).toBe('leo_park')

    const unmuted = db.unmuteUser(1, 'leo_park')
    expect(unmuted.is_muted_by_me).toBe(false)
  })

  it('reportPost inserts reports row with real SQL and rejects self-report', () => {
    const reported = db.reportPost(1, 13, 'Spammy demo post for unit test')
    expect(reported.report.post_id).toBe(13)
    expect(reported.report.reason).toMatch(/Spammy/)
    expect(reported.trace[0]!.sql).toMatch(/INSERT INTO reports/i)
    expect(reported.trace[0]!.rows[0]).toMatchObject({ post_id: 13, reporter_id: 1 })

    // Post 1 is by anton_v
    expect(() => db.reportPost(1, 1, 'own post')).toThrow(/own post/i)
    expect(() => db.reportPost(1, 13, '')).toThrow(/1-500/)
  })

  it('idempotent block/mute and cannot target self', () => {
    db.blockUser(4, 'zara_okafor')
    const again = db.blockUser(4, 'zara_okafor')
    expect(again.trace[0]!.rows[0]).toMatchObject({ changes: 0 })
    expect(() => db.blockUser(1, 'anton_v')).toThrow(/yourself/i)
    expect(() => db.muteUser(1, 'anton_v')).toThrow(/yourself/i)
  })
})
