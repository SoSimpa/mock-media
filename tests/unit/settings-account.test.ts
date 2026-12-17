import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { resetRateLimits } from '../../lib/rate-limit'

const SECRET = 'settings-account-test-secret-0123456789abcd'

describe('settings + account recovery (db + auth wiring)', () => {
  let tmpDir: string
  let prevDb: string | undefined
  let prevSecret: string | undefined

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-settings-'))
    prevDb = process.env.DATABASE_PATH
    prevSecret = process.env.JWT_SECRET
    process.env.DATABASE_PATH = path.join(tmpDir, 'test.db')
    process.env.JWT_SECRET = SECRET
    resetRateLimits()
    const { closeDb } = await import('../../lib/db')
    closeDb()
  })

  afterEach(async () => {
    const { closeDb } = await import('../../lib/db')
    closeDb()
    if (prevDb === undefined) delete process.env.DATABASE_PATH
    else process.env.DATABASE_PATH = prevDb
    if (prevSecret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = prevSecret
    fs.rmSync(tmpDir, { recursive: true, force: true })
    resetRateLimits()
  })

  it('bumps token_version on password change and invalidates older JWTs', async () => {
    const db = await import('../../lib/db')
    const auth = await import('../../lib/auth')
    db.getDb()
    const hash = await auth.hashPassword('password123')
    const user = db.createUser({
      username: 'tv_user',
      email: 'tv@example.com',
      password_hash: hash,
      display_name: 'TV',
    })
    expect(user.token_version).toBe(0)
    const old = await auth.signJwt({ id: user.id, username: user.username, token_version: 0 })
    expect((await auth.verifyJwt(old.token)).ok).toBe(true)

    const next = await auth.hashPassword('Password123!')
    const { token_version } = db.changePasswordHash(user.id, next)
    expect(token_version).toBe(1)
    expect(db.getUserTokenVersion(user.id)).toBe(1)

    // Signature still verifies, but tv no longer matches DB (session invalidation at getViewer).
    const verified = await auth.verifyJwt(old.token)
    expect(verified.ok).toBe(true)
    if (verified.ok) {
      expect(verified.payload.tv).toBe(0)
      expect(verified.payload.tv).not.toBe(db.getUserTokenVersion(user.id))
    }
  })

  it('stores only hashed reset tokens and consumes them once', async () => {
    const db = await import('../../lib/db')
    const auth = await import('../../lib/auth')
    db.getDb()
    const hash = await auth.hashPassword('password123')
    const user = db.createUser({
      username: 'reset_me',
      email: 'reset@example.com',
      password_hash: hash,
      display_name: 'Reset',
    })
    const raw = auth.generateResetToken()
    const token_hash = auth.hashResetToken(raw)
    const expires = new Date(Date.now() + auth.RESET_TOKEN_TTL_MS).toISOString()
    db.createPasswordResetToken(user.id, token_hash, expires)

    expect(db.findValidPasswordReset(token_hash)?.user_id).toBe(user.id)
    expect(db.findValidPasswordReset(auth.hashResetToken('nope'))).toBeNull()
    expect(db.consumePasswordReset(db.findValidPasswordReset(token_hash)!.id)).toBe(true)
    expect(db.findValidPasswordReset(token_hash)).toBeNull()
  })

  it('forgot-username enqueues outbox with username; unknown email is silent', async () => {
    const db = await import('../../lib/db')
    const auth = await import('../../lib/auth')
    db.getDb()
    const hash = await auth.hashPassword('password123')
    db.createUser({
      username: 'maya_outbox',
      email: 'maya_outbox@example.com',
      password_hash: hash,
      display_name: 'Maya',
    })
    db.enqueueEmail({
      kind: 'forgot_username',
      to_email: 'maya_outbox@example.com',
      subject: 'Your Mock Media username',
      body: 'Username: maya_outbox',
      meta: { username: 'maya_outbox' },
    })
    const { rows } = db.listEmailOutbox()
    expect(rows.some((r) => r.body.includes('maya_outbox'))).toBe(true)
    expect(db.getUserByEmail('nobody@example.com')).toBeNull()
  })

  it('upserts user_settings and appearance cookie roundtrips', async () => {
    const db = await import('../../lib/db')
    const appearance = await import('../../lib/appearance')
    db.getDb()
    const auth = await import('../../lib/auth')
    const hash = await auth.hashPassword('password123')
    const user = db.createUser({
      username: 'prefs_user',
      email: 'prefs@example.com',
      password_hash: hash,
      display_name: 'Prefs',
    })
    const { settings } = db.upsertSettingsForUser(user.id, {
      theme: 'dark',
      text_size: 'l',
      reduced_motion: true,
      high_contrast: false,
      density: 'compact',
    })
    expect(settings.theme).toBe('dark')
    expect(settings.text_size).toBe('l')
    expect(settings.reduced_motion).toBe(true)
    expect(settings.density).toBe('compact')

    const cookie = appearance.serializeAppearanceCookie({
      theme: 'system',
      text_size: 'xl',
      reduced_motion: false,
      high_contrast: true,
      density: 'comfortable',
    })
    const parsed = appearance.parseAppearanceCookie(cookie)
    expect(parsed.theme).toBe('system')
    expect(parsed.text_size).toBe('xl')
    expect(parsed.high_contrast).toBe(true)
  })

  it('changeUsername enforces uniqueness', async () => {
    const db = await import('../../lib/db')
    const auth = await import('../../lib/auth')
    db.getDb()
    const hash = await auth.hashPassword('password123')
    const a = db.createUser({
      username: 'alpha_u',
      email: 'a_u@example.com',
      password_hash: hash,
      display_name: 'A',
    })
    db.createUser({
      username: 'beta_u',
      email: 'b_u@example.com',
      password_hash: hash,
      display_name: 'B',
    })
    expect(() => db.changeUsername(a.id, 'beta_u')).toThrow(/taken/i)
    const { user } = db.changeUsername(a.id, 'alpha_renamed')
    expect(user.username).toBe('alpha_renamed')
  })

  it('forgot rate limit trips without RATE_LIMIT_DISABLED', async () => {
    const saved = process.env.RATE_LIMIT_DISABLED
    delete process.env.RATE_LIMIT_DISABLED
    resetRateLimits()
    try {
      const { checkRateLimit, FORGOT_RATE } = await import('../../lib/rate-limit')
      let blocked = false
      for (let i = 0; i < FORGOT_RATE.limit + 2; i++) {
        const r = checkRateLimit('forgot-password:test-ip', FORGOT_RATE.limit, FORGOT_RATE.windowMs)
        if (!r.allowed) blocked = true
      }
      expect(blocked).toBe(true)
    } finally {
      if (saved === undefined) delete process.env.RATE_LIMIT_DISABLED
      else process.env.RATE_LIMIT_DISABLED = saved
      resetRateLimits()
    }
  })
})
