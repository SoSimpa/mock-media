/**
 * Milestone 2: local image uploads, reposts, quotes, bookmarks — real SQL traces.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** Minimal valid PNG (1×1). */
function png1x1(): Buffer {
  return Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  )
}

/** Minimal JPEG (SOI + short trailer; sniff only checks FF D8 FF). */
function jpegStub(): Buffer {
  return Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00,
    0x00, 0xff, 0xd9,
  ])
}

type DbModule = typeof import('../../lib/db')
type UploadsModule = typeof import('../../lib/uploads')
let db: DbModule
let uploads: UploadsModule
let dir: string
let uploadDir: string

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-media-ms-'))
  uploadDir = path.join(dir, 'uploads')
  process.env.DATABASE_PATH = path.join(dir, 't.db')
  process.env.UPLOADS_PATH = uploadDir
  db = await import('../../lib/db')
  uploads = await import('../../lib/uploads')
  db.closeDb()
  db.getDb()
})

afterAll(() => {
  db?.closeDb()
  if (dir) fs.rmSync(dir, { recursive: true, force: true })
})

describe('image uploads', () => {
  it('saves PNG under uploads/posts/<userId>/ and serves via readUpload', () => {
    const saved = uploads.saveImageUpload({
      userId: 1,
      purpose: 'post',
      buffer: png1x1(),
      declaredMime: 'image/png',
    })
    expect(saved.media_mime).toBe('image/png')
    expect(saved.media_path).toMatch(/^posts\/1\/[a-f0-9-]{36}\.png$/)
    expect(saved.url).toBe('/api/media/' + saved.media_path)
    expect(fs.existsSync(path.join(uploadDir, saved.media_path))).toBe(true)
    const read = uploads.readUpload(saved.media_path)
    expect(read?.mime).toBe('image/png')
    expect(read?.buffer.equals(png1x1())).toBe(true)
  })

  it('rejects non-image bytes and oversized buffers', () => {
    expect(() =>
      uploads.saveImageUpload({ userId: 1, purpose: 'post', buffer: Buffer.from('not-an-image') }),
    ).toThrow(/JPEG|PNG|WebP|GIF/)
    const big = Buffer.concat([png1x1(), Buffer.alloc(uploads.MAX_UPLOAD_BYTES)])
    expect(() => uploads.saveImageUpload({ userId: 1, purpose: 'post', buffer: big })).toThrow(/at most/)
  })

  it('rejects Content-Type that disagrees with magic bytes', () => {
    expect(() =>
      uploads.saveImageUpload({
        userId: 1,
        purpose: 'post',
        buffer: png1x1(),
        declaredMime: 'image/jpeg',
      }),
    ).toThrow(/Content-Type/)
  })

  it('blocks path traversal on resolve/read', () => {
    expect(() => uploads.resolveUploadPath('../etc/passwd')).toThrow(/Invalid media path/)
    expect(() => uploads.resolveUploadPath('posts/1/../../secret.png')).toThrow(/Invalid media path/)
    expect(() => uploads.readUpload('posts/1/not-a-uuid.png')).toThrow(/Invalid media path/)
  })
})

describe('createPost with media + quote', () => {
  it('attaches owned media and returns media_url on PostView', () => {
    const saved = uploads.saveImageUpload({
      userId: 1,
      purpose: 'post',
      buffer: jpegStub(),
      declaredMime: 'image/jpeg',
    })
    const post = db.createPost(1, 'photo post #media', {
      media_path: saved.media_path,
      media_mime: saved.media_mime,
    })
    expect(post.media_path).toBe(saved.media_path)
    expect(post.media_mime).toBe('image/jpeg')
    expect(post.media_url).toBe(saved.url)
    expect(post.repost_count).toBe(0)
    expect(post.reposted_by_me).toBe(false)
    expect(post.bookmarked_by_me).toBe(false)
  })

  it('rejects media_path owned by another user', () => {
    const saved = uploads.saveImageUpload({
      userId: 2,
      purpose: 'post',
      buffer: png1x1(),
      declaredMime: 'image/png',
    })
    expect(() =>
      db.createPost(1, 'steal media', { media_path: saved.media_path, media_mime: saved.media_mime }),
    ).toThrow(/owned by you/)
  })

  it('creates a quote with quoted_post filled and a quote notification', () => {
    const original = db.createPost(2, 'original for quote')
    const quote = db.createPost(1, 'my commentary', { quote_of_post_id: original.id })
    expect(quote.quote_of_post_id).toBe(original.id)
    expect(quote.quoted_post?.id).toBe(original.id)
    expect(quote.quoted_post?.body).toBe('original for quote')
    expect(quote.quoted_post?.quoted_post).toBeNull()

    const notifs = db.getNotifications(2, { limit: 20 })
    expect(notifs.notifications.some((n) => n.type === 'quote' && n.post_id === quote.id)).toBe(true)
  })
})

describe('reposts', () => {
  it('idempotent repost/unrepost with real INSERT/DELETE traces', () => {
    const post = db.createPost(2, 'repost target')
    const a = db.repostPost(1, post.id)
    expect(a.reposted_by_me).toBe(true)
    expect(a.repost_count).toBe(1)
    expect(a.trace[0].sql).toMatch(/INSERT INTO reposts/)
    expect(JSON.stringify(a.trace)).not.toMatch(/reconstructed|illustrative/i)

    const again = db.repostPost(1, post.id)
    expect(again.repost_count).toBe(1)
    expect(again.trace[0].note).toMatch(/already reposted/i)

    const view = db.getPost(post.id, 1).post!
    expect(view.reposted_by_me).toBe(true)
    expect(view.repost_count).toBe(1)

    const notifs = db.getNotifications(2, { limit: 50 })
    expect(notifs.notifications.some((n) => n.type === 'repost' && n.post_id === post.id)).toBe(true)

    const b = db.unrepostPost(1, post.id)
    expect(b.reposted_by_me).toBe(false)
    expect(b.repost_count).toBe(0)
    expect(b.trace[0].sql).toMatch(/DELETE FROM reposts/)
  })
})

describe('bookmarks', () => {
  it('idempotent bookmark with private list + SQL trace', () => {
    const post = db.createPost(2, 'bookmark me')
    const a = db.bookmarkPost(1, post.id)
    expect(a.bookmarked_by_me).toBe(true)
    expect(a.trace[0].sql).toMatch(/INSERT INTO bookmarks/)
    expect(a.trace[0].note).toMatch(/private/i)

    const again = db.bookmarkPost(1, post.id)
    expect(again.trace[0].note).toMatch(/already bookmarked/i)

    const list = db.getBookmarks(1, { limit: 20 })
    expect(list.posts.some((p) => p.id === post.id && p.bookmarked_by_me)).toBe(true)
    expect(list.trace.sql).toMatch(/FROM bookmarks/)
    expect(JSON.stringify(list.trace)).not.toMatch(/reconstructed|illustrative/i)

    const b = db.unbookmarkPost(1, post.id)
    expect(b.bookmarked_by_me).toBe(false)
    expect(db.getBookmarks(1, { limit: 50 }).posts.every((p) => p.id !== post.id)).toBe(true)
  })
})
