import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { SignJWT } from 'jose'
import * as auth from '../../lib/auth'

const SECRET = 'qa-regression-secret-0123456789-0123456789'
const KEY = new TextEncoder().encode(SECRET)
const OTHER_KEY = new TextEncoder().encode('another-secret-another-secret-another-secret')
const savedSecret = process.env.JWT_SECRET

beforeAll(() => {
  process.env.JWT_SECRET = SECRET
})
afterAll(() => {
  if (savedSecret === undefined) delete process.env.JWT_SECRET
  else process.env.JWT_SECRET = savedSecret
})

const now = () => Math.floor(Date.now() / 1000)

type Claims = Record<string, unknown>
function baseClaims(): Claims {
  return { username: 'anton_v', tv: 0, sub: '1', iss: 'mock-media', iat: now(), exp: now() + 3600 }
}

async function sign(claims: Claims, opts: { alg?: string; key?: Uint8Array } = {}) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: opts.alg ?? 'HS256', typ: 'JWT' })
    .sign(opts.key ?? KEY)
}

describe('JWT issuer (project renamed to Mock Media)', () => {
  it('uses issuer "mock-media"', () => {
    expect(auth.JWT_ISSUER).toBe('mock-media')
  })

  it('signs tokens whose payload carries iss "mock-media" and tv', async () => {
    const s = await auth.signJwt({ id: 7, username: 'anton_v', token_version: 3 })
    expect(s.payload.iss).toBe('mock-media')
    expect(s.header.alg).toBe('HS256')
    expect(s.payload.sub).toBe('7')
    expect(s.payload.tv).toBe(3)
    expect(s.payload.exp - s.payload.iat).toBe(auth.JWT_TTL_SECONDS)
  })

  it('rejects the old issuer "mock-social"', async () => {
    const t = await sign({ ...baseClaims(), iss: 'mock-social' })
    expect(await auth.verifyJwt(t)).toEqual({ ok: false, reason: 'invalid' })
  })
})

describe('JWT verification (BUG-001 regression)', () => {
  it('accepts a valid token', async () => {
    const s = await auth.signJwt({ id: 7, username: 'anton_v' })
    const r = await auth.verifyJwt(s.token)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.userId).toBe(7)
  })

  it('accepts a hand-signed token with all required claims', async () => {
    const r = await auth.verifyJwt(await sign(baseClaims()))
    expect(r.ok).toBe(true)
  })

  it('rejects a correctly signed token without exp', async () => {
    const c = baseClaims()
    delete c.exp
    expect(await auth.verifyJwt(await sign(c))).toEqual({ ok: false, reason: 'invalid' })
  })

  it('rejects a correctly signed token without iat', async () => {
    const c = baseClaims()
    delete c.iat
    expect(await auth.verifyJwt(await sign(c))).toEqual({ ok: false, reason: 'invalid' })
  })

  it('rejects a correctly signed token without sub', async () => {
    const c = baseClaims()
    delete c.sub
    expect(await auth.verifyJwt(await sign(c))).toEqual({ ok: false, reason: 'invalid' })
  })

  it('rejects a token without iss', async () => {
    const c = baseClaims()
    delete c.iss
    expect(await auth.verifyJwt(await sign(c))).toEqual({ ok: false, reason: 'invalid' })
  })

  it('rejects a token without username', async () => {
    const c = baseClaims()
    delete c.username
    expect(await auth.verifyJwt(await sign(c))).toEqual({ ok: false, reason: 'invalid' })
  })

  it('rejects a token without tv (token_version)', async () => {
    const c = baseClaims()
    delete c.tv
    expect(await auth.verifyJwt(await sign(c))).toEqual({ ok: false, reason: 'invalid' })
  })

  it('rejects a negative tv', async () => {
    expect(await auth.verifyJwt(await sign({ ...baseClaims(), tv: -1 }))).toEqual({
      ok: false,
      reason: 'invalid',
    })
  })

  it('rejects non-numeric, zero and negative sub', async () => {
    for (const sub of ['abc', '0', '-3']) {
      expect(await auth.verifyJwt(await sign({ ...baseClaims(), sub }))).toEqual({ ok: false, reason: 'invalid' })
    }
  })

  it('rejects a tampered payload', async () => {
    const s = await auth.signJwt({ id: 7, username: 'anton_v' })
    const [h, p, sig] = s.token.split('.')
    const payload = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'))
    const tampered = Buffer.from(JSON.stringify({ ...payload, sub: '1' })).toString('base64url')
    expect(await auth.verifyJwt(h + '.' + tampered + '.' + sig)).toEqual({ ok: false, reason: 'invalid' })
  })

  it('rejects alg "none"', async () => {
    const s = await auth.signJwt({ id: 7, username: 'anton_v' })
    const [, p] = s.token.split('.')
    const none = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')
    expect(await auth.verifyJwt(none + '.' + p + '.')).toEqual({ ok: false, reason: 'invalid' })
  })

  it('rejects HS512 signed with the same secret (algorithm confusion)', async () => {
    const t = await sign(baseClaims(), { alg: 'HS512' })
    expect(await auth.verifyJwt(t)).toEqual({ ok: false, reason: 'invalid' })
  })

  it('rejects an expired token with reason "expired"', async () => {
    const t = await sign({ ...baseClaims(), iat: now() - 7200, exp: now() - 3600 })
    expect(await auth.verifyJwt(t)).toEqual({ ok: false, reason: 'expired' })
  })

  it('rejects a token whose nbf is in the future', async () => {
    const t = await sign({ ...baseClaims(), nbf: now() + 3600, exp: now() + 7200 })
    expect(await auth.verifyJwt(t)).toEqual({ ok: false, reason: 'invalid' })
  })

  it('rejects a wrong issuer', async () => {
    const t = await sign({ ...baseClaims(), iss: 'evil' })
    expect(await auth.verifyJwt(t)).toEqual({ ok: false, reason: 'invalid' })
  })

  it('rejects a token signed with a different secret', async () => {
    const t = await sign(baseClaims(), { key: OTHER_KEY })
    expect(await auth.verifyJwt(t)).toEqual({ ok: false, reason: 'invalid' })
  })

  it('rejects malformed and missing tokens without throwing', async () => {
    expect(await auth.verifyJwt('abc')).toEqual({ ok: false, reason: 'invalid' })
    expect(await auth.verifyJwt('a.b')).toEqual({ ok: false, reason: 'invalid' })
    expect(await auth.verifyJwt('')).toEqual({ ok: false, reason: 'missing' })
    expect(await auth.verifyJwt(undefined)).toEqual({ ok: false, reason: 'missing' })
    expect(await auth.verifyJwt(null)).toEqual({ ok: false, reason: 'missing' })
  })

  it('throws (does not silently accept) when JWT_SECRET is missing or shorter than 32 chars', async () => {
    const s = await auth.signJwt({ id: 1, username: 'anton_v' })
    try {
      delete process.env.JWT_SECRET
      await expect(auth.verifyJwt(s.token)).rejects.toThrow(/JWT_SECRET/)
      await expect(auth.signJwt({ id: 1, username: 'anton_v' })).rejects.toThrow(/JWT_SECRET/)
      process.env.JWT_SECRET = 'too-short'
      await expect(auth.verifyJwt(s.token)).rejects.toThrow(/JWT_SECRET/)
      await expect(auth.signJwt({ id: 1, username: 'anton_v' })).rejects.toThrow(/JWT_SECRET/)
    } finally {
      process.env.JWT_SECRET = SECRET
    }
  })
})

describe('cookie options', () => {
  it('ms_token cookie is httpOnly, SameSite=Lax, Path=/, Max-Age=3600', () => {
    expect(auth.AUTH_COOKIE).toBe('ms_token')
    expect(auth.AUTH_COOKIE_OPTIONS.httpOnly).toBe(true)
    expect(auth.AUTH_COOKIE_OPTIONS.sameSite).toBe('lax')
    expect(auth.AUTH_COOKIE_OPTIONS.path).toBe('/')
    expect(auth.AUTH_COOKIE_OPTIONS.maxAge).toBe(3600)
  })
})

describe('password hashing (BUG-002 regression)', () => {
  it('produces $2b$ cost-10 hashes of length 60', async () => {
    const h = await auth.hashPassword('password123')
    expect(h).toMatch(/^\$2b\$10\$/)
    expect(h).toHaveLength(60)
    expect(auth.describeHash(h).cost).toBe(10)
    expect(auth.BCRYPT_COST).toBe(10)
  })

  it('uses a fresh random salt per hash', async () => {
    const hashes = await Promise.all([1, 2, 3, 4].map(() => auth.hashPassword('password123')))
    expect(new Set(hashes).size).toBe(hashes.length)
    expect(new Set(hashes.map((h) => h.slice(7, 29))).size).toBe(hashes.length)
  })

  it('verifies the correct password and rejects a wrong one', async () => {
    const h = await auth.hashPassword('password123')
    expect(await auth.verifyPassword('password123', h)).toBe(true)
    expect(await auth.verifyPassword('password124', h)).toBe(false)
    expect(await auth.verifyPassword('Password123', h)).toBe(false)
  })

  it('returns false for malformed stored hashes and non-string input', async () => {
    expect(await auth.verifyPassword('password123', 'plaintext')).toBe(false)
    expect(await auth.verifyPassword('password123', '')).toBe(false)
    expect(await auth.verifyPassword(undefined as unknown as string, await auth.hashPassword('password123'))).toBe(false)
  })

  it('rejects empty and too-short passwords (< 8 bytes)', async () => {
    await expect(auth.hashPassword('')).rejects.toBeInstanceOf(auth.PasswordError)
    await expect(auth.hashPassword('short')).rejects.toBeInstanceOf(auth.PasswordError)
    expect(auth.validatePassword('')).not.toBeNull()
    expect(auth.validatePassword(undefined)).not.toBeNull()
  })

  it('accepts exactly 8 and exactly 72 bytes', async () => {
    expect(await auth.verifyPassword('a'.repeat(8), await auth.hashPassword('a'.repeat(8)))).toBe(true)
    expect(await auth.verifyPassword('a'.repeat(72), await auth.hashPassword('a'.repeat(72)))).toBe(true)
  })

  it('rejects passwords longer than 72 UTF-8 bytes instead of truncating', async () => {
    await expect(auth.hashPassword('a'.repeat(73))).rejects.toBeInstanceOf(auth.PasswordError)
    expect(auth.passwordByteLength('😀'.repeat(18))).toBe(72)
    expect(auth.passwordByteLength('😀'.repeat(19))).toBe(76)
    await expect(auth.hashPassword('😀'.repeat(19))).rejects.toBeInstanceOf(auth.PasswordError)
    expect(auth.validatePassword('a'.repeat(73))).toMatch(/72/)
  })

  it('never matches a >72-byte candidate against the hash of its 72-byte prefix', async () => {
    const h = await auth.hashPassword('a'.repeat(72))
    expect(await auth.verifyPassword('a'.repeat(72) + 'DIFFERENT', h)).toBe(false)
  })

  it('roundtrips unicode passwords', async () => {
    const pw = 'pässwörd-😀-ñ'
    expect(await auth.verifyPassword(pw, await auth.hashPassword(pw))).toBe(true)
  })

  it('treats embedded NUL bytes as data (no truncation at NUL)', async () => {
    const h = await auth.hashPassword('abc\0defgh')
    expect(await auth.verifyPassword('abc\0defgh', h)).toBe(true)
    expect(await auth.verifyPassword('abc', h)).toBe(false)
  })
})

describe('email validation (BUG-003 regression)', () => {
  it('accepts valid emails (case-insensitively)', () => {
    for (const e of ['ok@example.com', 'a.b+c@sub.example.co.uk', 'anton@example.com', 'A@B.COM']) {
      expect(auth.isValidEmail(e), e).toBe(true)
    }
  })

  it('rejects malformed emails', () => {
    for (const e of [
      'g@x.<script>',
      'h k@x .com',
      'h k@x.com',
      'a@@b.com',
      'a@b..com',
      'nodot@localhost',
      'a@b.c',
      'a@-b.com',
      '.a@b.com',
      'a.@b.com',
      "x'--@a.bc",
      '',
    ]) {
      expect(auth.isValidEmail(e), e).toBe(false)
    }
    expect(auth.isValidEmail(null)).toBe(false)
  })
})

describe('avatar_url validation (BUG-005 regression)', () => {
  it('allows null/empty, http(s) and site-relative URLs', () => {
    for (const u of [null, undefined, '', 'https://example.com/a.png', 'http://example.com/a.png', '/avatars/a.png']) {
      expect(auth.isValidAvatarUrl(u), String(u)).toBe(true)
    }
  })

  it('rejects javascript:, data:, vbscript: and protocol-relative URLs', () => {
    for (const u of [
      'javascript:alert(1)',
      'JaVaScRiPt:alert(1)',
      ' javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      '//evil.com/a.png',
      'https://example.com/a b.png',
      'https://',
    ]) {
      expect(auth.isValidAvatarUrl(u), u).toBe(false)
    }
  })
})

describe('debug endpoint gate (BUG-006 regression)', () => {
  it('is enabled only when DEBUG_ENDPOINTS=1 and NODE_ENV is not production', () => {
    const savedDebug = process.env.DEBUG_ENDPOINTS
    const env = process.env as Record<string, string | undefined>
    const savedNode = env.NODE_ENV
    try {
      delete process.env.DEBUG_ENDPOINTS
      expect(auth.debugEndpointsEnabled()).toBe(false)
      process.env.DEBUG_ENDPOINTS = '1'
      env.NODE_ENV = 'development'
      expect(auth.debugEndpointsEnabled()).toBe(true)
      env.NODE_ENV = 'production'
      expect(auth.debugEndpointsEnabled()).toBe(false)
    } finally {
      if (savedDebug === undefined) delete process.env.DEBUG_ENDPOINTS
      else process.env.DEBUG_ENDPOINTS = savedDebug
      if (savedNode === undefined) delete env.NODE_ENV
      else env.NODE_ENV = savedNode
    }
  })
})

describe('password strength + reset helpers', () => {
  it('scores weak demo password below strong threshold', () => {
    const s = auth.scorePassword('password123')
    expect(s.ok).toBe(false)
    expect(s.score).toBeLessThan(3)
  })

  it('accepts a strong password for change/reset', () => {
    expect(auth.validateStrongPassword('Password123!')).toBeNull()
    expect(auth.scorePassword('Password123!').ok).toBe(true)
  })

  it('hashes reset tokens with SHA-256 hex', () => {
    const raw = auth.generateResetToken()
    expect(raw.length).toBeGreaterThan(20)
    const h = auth.hashResetToken(raw)
    expect(h).toMatch(/^[a-f0-9]{64}$/)
    expect(auth.hashResetToken(raw)).toBe(h)
    expect(auth.hashResetToken(raw + 'x')).not.toBe(h)
  })

  it('devOutboxEnabled is true in non-production or with DEBUG_ENDPOINTS', () => {
    const savedDebug = process.env.DEBUG_ENDPOINTS
    const env = process.env as Record<string, string | undefined>
    const savedNode = env.NODE_ENV
    try {
      env.NODE_ENV = 'development'
      delete process.env.DEBUG_ENDPOINTS
      expect(auth.devOutboxEnabled()).toBe(true)
      env.NODE_ENV = 'production'
      delete process.env.DEBUG_ENDPOINTS
      expect(auth.devOutboxEnabled()).toBe(false)
      process.env.DEBUG_ENDPOINTS = '1'
      expect(auth.devOutboxEnabled()).toBe(true)
    } finally {
      if (savedDebug === undefined) delete process.env.DEBUG_ENDPOINTS
      else process.env.DEBUG_ENDPOINTS = savedDebug
      if (savedNode === undefined) delete env.NODE_ENV
      else env.NODE_ENV = savedNode
    }
  })
})
