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

/** Minimal MP4: ftyp + moov/mvhd (timescale=1000, duration=2500 → 2.5s). */
function mp4Stub(durationMs = 2500): Buffer {
  function box(type: string, payload: Buffer) {
    const header = Buffer.alloc(8)
    header.writeUInt32BE(8 + payload.length, 0)
    header.write(type, 4, 4, 'ascii')
    return Buffer.concat([header, payload])
  }
  const ftyp = box(
    'ftyp',
    Buffer.concat([Buffer.from('isom'), Buffer.from([0, 0, 0, 0]), Buffer.from('isomavc1')]),
  )
  const mvhdPayload = Buffer.alloc(108)
  mvhdPayload.writeUInt32BE(0, 0) // version+flags
  mvhdPayload.writeUInt32BE(1000, 12) // timescale
  mvhdPayload.writeUInt32BE(durationMs, 16) // duration in timescale units
  mvhdPayload.writeUInt32BE(0x00010000, 20) // rate
  mvhdPayload.writeUInt16BE(0x0100, 24) // volume
  const moov = box('moov', box('mvhd', mvhdPayload))
  return Buffer.concat([ftyp, moov])
}

/** Minimal WebM: EBML header magic only (sniff). */
function webmStub(): Buffer {
  return Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x1f])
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
    expect(post.media).toHaveLength(1)
    expect(post.media[0]!.kind).toBe('image')
    expect(post.media[0]!.path).toBe(saved.media_path)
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

describe('video uploads', () => {
  it('sniffs mp4/webm, parses mp4 duration, rejects oversized and too-long mp4', () => {
    const mp4 = mp4Stub(2500)
    expect(uploads.sniffVideoMime(mp4)).toBe('video/mp4')
    expect(uploads.parseMp4DurationMs(mp4)).toBe(2500)
    expect(uploads.sniffVideoMime(webmStub())).toBe('video/webm')

    const saved = uploads.saveVideoUpload({
      userId: 1,
      buffer: mp4,
      declaredMime: 'video/mp4',
    })
    expect(saved.kind).toBe('video')
    expect(saved.media_mime).toBe('video/mp4')
    expect(saved.duration_ms).toBe(2500)
    expect(saved.media_path).toMatch(/^posts\/1\/[a-f0-9-]{36}\.mp4$/)
    expect(fs.existsSync(path.join(uploadDir, saved.media_path))).toBe(true)

    expect(() =>
      uploads.saveVideoUpload({ userId: 1, buffer: Buffer.from('not-video'), declaredMime: 'video/mp4' }),
    ).toThrow(/MP4|WebM/)

    const long = mp4Stub(uploads.MAX_VIDEO_DURATION_MS + 1000)
    expect(() => uploads.saveVideoUpload({ userId: 1, buffer: long, declaredMime: 'video/mp4' })).toThrow(
      /3 minutes/,
    )

    const big = Buffer.concat([mp4, Buffer.alloc(uploads.MAX_VIDEO_BYTES)])
    expect(() => uploads.saveVideoUpload({ userId: 1, buffer: big })).toThrow(/50 MB/)
  })

  it('createPost stores video in media table with SQL-backed PostView.media', () => {
    const saved = uploads.saveVideoUpload({
      userId: 1,
      buffer: mp4Stub(2000),
      declaredMime: 'video/mp4',
      posterBuffer: png1x1(),
      posterDeclaredMime: 'image/png',
    })
    expect(saved.poster_path).toMatch(/^posts\/1\//)

    const post = db.createPost(1, 'video post #clip', {
      media: [
        {
          kind: 'video',
          path: saved.media_path,
          mime: saved.media_mime,
          position: 0,
          bytes: saved.bytes,
          duration_ms: saved.duration_ms,
          poster_path: saved.poster_path,
        },
      ],
    })
    expect(post.media).toHaveLength(1)
    expect(post.media[0]!.kind).toBe('video')
    expect(post.media[0]!.mime).toBe('video/mp4')
    expect(post.media[0]!.duration_ms).toBe(2000)
    expect(post.media[0]!.poster_path).toBe(saved.poster_path)
    expect(post.media[0]!.url).toBe(saved.url)
    expect(post.media_url).toBe(saved.url)
    // Legacy columns stay null for video-only (upgrade-path CHECK may be image-only).
    expect(post.media_path).toBe(saved.media_path)
    expect(post.media_mime).toBe('video/mp4')

    const row = db
      .getDb()
      .prepare('SELECT kind, mime, duration_ms, poster_path FROM media WHERE post_id = ?')
      .get(post.id) as { kind: string; mime: string; duration_ms: number; poster_path: string }
    expect(row.kind).toBe('video')
    expect(row.mime).toBe('video/mp4')
    expect(row.duration_ms).toBe(2000)
    expect(row.poster_path).toBe(saved.poster_path)
  })

  it('supports multi-image via media array', () => {
    const a = uploads.saveImageUpload({ userId: 1, purpose: 'post', buffer: png1x1(), declaredMime: 'image/png' })
    const b = uploads.saveImageUpload({ userId: 1, purpose: 'post', buffer: jpegStub(), declaredMime: 'image/jpeg' })
    const post = db.createPost(1, 'album', {
      media: [
        { kind: 'image', path: a.media_path, mime: a.media_mime, position: 0 },
        { kind: 'image', path: b.media_path, mime: b.media_mime, position: 1 },
      ],
    })
    expect(post.media).toHaveLength(2)
    expect(post.media.map((m) => m.mime)).toEqual(['image/png', 'image/jpeg'])
    expect(post.media_path).toBe(a.media_path)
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
