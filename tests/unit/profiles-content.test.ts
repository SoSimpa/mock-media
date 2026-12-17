/**
 * Milestone 2: profile edit, follow lists, edit/delete posts & comments, mentions/hashtags.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

type DbModule = typeof import('../../lib/db')
let db: DbModule
let dir: string

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-media-pc-'))
  process.env.DATABASE_PATH = path.join(dir, 't.db')
  db = await import('../../lib/db')
  db.closeDb()
  db.getDb()
})

afterAll(() => {
  db?.closeDb()
  if (dir) fs.rmSync(dir, { recursive: true, force: true })
})

describe('profile update', () => {
  it('updates display_name, bio, avatar_url with a real UPDATE trace', () => {
    const { profile, trace } = db.updateProfile(1, {
      display_name: 'Anton Edited',
      bio: 'Teaching SQLite @mentions',
      avatar_url: 'https://example.com/a.png',
    })
    expect(profile.user.display_name).toBe('Anton Edited')
    expect(profile.user.bio).toBe('Teaching SQLite @mentions')
    expect(profile.user.avatar_url).toBe('https://example.com/a.png')
    expect(trace[0].sql).toMatch(/UPDATE users SET display_name/)
    expect(trace[0].params).toMatchObject({ id: 1, display_name: 'Anton Edited' })
    expect(JSON.stringify(trace)).not.toMatch(/reconstructed|illustrative/i)
  })

  it('rejects empty display_name and overlong bio', () => {
    expect(() => db.updateProfile(1, { display_name: '   ', bio: null, avatar_url: null })).toThrow(/Display name/)
    expect(() =>
      db.updateProfile(1, { display_name: 'Ok', bio: 'x'.repeat(281), avatar_url: null }),
    ).toThrow(/280/)
  })

  it('clears bio and avatar when null', () => {
    db.updateProfile(1, { display_name: 'Anton Vulaj', bio: 'temp', avatar_url: 'https://example.com/x.png' })
    const { profile } = db.updateProfile(1, { display_name: 'Anton Vulaj', bio: null, avatar_url: null })
    expect(profile.user.bio).toBeNull()
    expect(profile.user.avatar_url).toBeNull()
  })
})

describe('follower / following lists', () => {
  it('returns users with SQL traces', () => {
    const followers = db.getFollowers('maya_chen', 1)
    expect(followers).not.toBeNull()
    expect(followers!.trace.sql).toMatch(/FROM follows/)
    expect(followers!.trace.label).toMatch(/Followers/i)

    const following = db.getFollowing('anton_v', 1)
    expect(following).not.toBeNull()
    expect(following!.users.length).toBeGreaterThan(0)
    expect(following!.trace.sql).toMatch(/followee_id/)
  })

  it('returns null for unknown usernames', () => {
    expect(db.getFollowers('nobody_zz', 1)).toBeNull()
    expect(db.getFollowing('nobody_zz', 1)).toBeNull()
  })
})

describe('edit / delete posts and comments', () => {
  it('updatePost sets edited_at and re-links hashtags', () => {
    const created = db.createPost(1, 'hello #oldtag @maya_chen')
    expect(created.edited_at).toBeNull()

    const result = db.updatePost(created.id, 1, 'updated #newtag @leo_park')
    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    expect(result.post.body).toBe('updated #newtag @leo_park')
    expect(result.post.edited_at).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(result.trace[0].sql).toMatch(/UPDATE posts SET body/)
    expect(result.trace[0].note).toMatch(/edited_at/)

    const tags = db.searchHashtags('newtag', 10)
    expect(tags.hashtags.some((h) => h.tag === 'newtag')).toBe(true)
  })

  it('updatePost forbids non-authors', () => {
    const created = db.createPost(1, 'mine only')
    expect(db.updatePost(created.id, 2, 'hijack')).toEqual({ status: 'forbidden' })
  })

  it('updateComment sets edited_at; deleteComment cascades replies', () => {
    const post = db.createPost(1, 'comment edit target')
    const parent = db.createComment(post.id, 1, 'parent body')
    expect(parent.comment.edited_at).toBeNull()
    const child = db.createComment(post.id, 2, 'child body', parent.comment.id)

    const edited = db.updateComment(parent.comment.id, 1, 'parent edited @maya_chen')
    expect(edited.status).toBe('ok')
    if (edited.status !== 'ok') return
    expect(edited.comment.body).toBe('parent edited @maya_chen')
    expect(edited.comment.edited_at).toBeTruthy()
    expect(edited.trace[0].sql).toMatch(/UPDATE comments SET body/)

    expect(db.updateComment(parent.comment.id, 2, 'nope')).toEqual({ status: 'forbidden' })

    const del = db.deleteComment(parent.comment.id, 1)
    expect(del.status).toBe('deleted')
    if (del.status !== 'deleted') return
    expect(del.post_id).toBe(post.id)
    const cascade = del.trace.find((t) => /CASCADE/i.test(t.label))
    expect(cascade?.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ table: 'comments', rows_removed: 1 }),
        expect.objectContaining({ table: 'comments (replies)', rows_removed: 1 }),
      ]),
    )
    expect(db.getComments(post.id).comments.find((c) => c.id === child.comment.id)).toBeUndefined()
  })

  it('getPost / getComments expose edited_at on views', () => {
    const post = db.createPost(1, 'edited label check')
    db.updatePost(post.id, 1, 'edited label check 2')
    const viewed = db.getPost(post.id, 1).post!
    expect(viewed.edited_at).toBeTruthy()

    const c = db.createComment(post.id, 1, 'c1')
    db.updateComment(c.comment.id, 1, 'c1 edited')
    const thread = db.getComments(post.id).comments
    expect(thread.find((x) => x.id === c.comment.id)?.edited_at).toBeTruthy()
  })
})
