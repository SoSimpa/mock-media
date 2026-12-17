/**
 * Live HTTP security / auth / cookie / SQLi pass against a production server (next start)
 * on a throwaway SQLite DB in /tmp. Requires a current build (npm run build).
 * Uses ports 3111 (normal) — never port 3000, never data/app.db.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { SignJWT } from 'jose'

const root = path.resolve(__dirname, '../..')
const PORT = Number(process.env.QA_API_PORT ?? 3111)
const BASE = 'http://127.0.0.1:' + PORT
const appDb = path.join(root, 'data/app.db')
const appDbMtime = fs.existsSync(appDb) ? fs.statSync(appDb).mtimeMs : null

let dir: string
let dbPath: string
let server: ChildProcess | undefined
let serverLog = ''

function jwtSecret(): string {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET
  const env = fs.readFileSync(path.join(root, '.env.local'), 'utf8')
  const line = env.split('\n').find((l) => l.startsWith('JWT_SECRET='))
  if (!line) throw new Error('JWT_SECRET not found')
  return line.slice('JWT_SECRET='.length).trim().replace(/^["']|["']$/g, '')
}

async function waitReady(url: string, timeoutMs = 60_000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url + '/api/feed?limit=1')
      if (r.status < 500) return
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 300))
  }
  throw new Error('server did not become ready: ' + serverLog.slice(-2000))
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
/** Shape of the JSON bodies these tests read (all fields optional; assertions check them). */
type ApiBody = {
  user?: { username: string; display_name: string; [key: string]: Json } | null
  post?: { id: number; body: string }
  comment?: { id: number; body: string }
  error?: { code: string; message: string; field?: string }
  [key: string]: Json | undefined
}
type Res = { status: number; headers: Headers; body: ApiBody; text: string }
async function call(
  method: string,
  p: string,
  opts: { body?: unknown; raw?: string; cookie?: string; headers?: Record<string, string> } = {},
): Promise<Res> {
  const headers: Record<string, string> = { 'content-type': 'application/json', ...(opts.headers ?? {}) }
  if (opts.cookie) headers.cookie = opts.cookie
  const data = opts.raw !== undefined ? opts.raw : opts.body !== undefined ? JSON.stringify(opts.body) : undefined
  const r = await fetch(BASE + p, { method, headers, body: data, redirect: 'manual' })
  const text = await r.text()
  let body: ApiBody = {}
  try {
    const parsed: unknown = JSON.parse(text)
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) body = parsed as ApiBody
  } catch {
    body = {}
  }
  return { status: r.status, headers: r.headers, body, text }
}

function setCookie(r: Res): string {
  return r.headers.get('set-cookie') ?? ''
}
function tokenCookie(r: Res): string {
  return setCookie(r).split(';')[0]
}

async function signup(username: string, extra: Record<string, unknown> = {}) {
  return call('POST', '/api/auth/signup', {
    body: { username, email: username + '@example.com', display_name: username, password: 'password123', ...extra },
  })
}
async function login(username: string, password = 'password123') {
  return call('POST', '/api/auth/login', { body: { username, password } })
}

let alice = ''
let bob = ''

function portInUse(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.once('error', () => resolve(true))
    server.once('listening', () => {
      server.close(() => resolve(false))
    })
    server.listen(port, '127.0.0.1')
  })
}

beforeAll(async () => {
  // Refuse to attach to a server someone else started on this port.
  // Use a bind probe (no `ss` dependency) so CI/cloud agents without iproute2 still work.
  if (await portInUse(PORT)) throw new Error('port ' + PORT + ' is already in use; set QA_API_PORT')
  if (!fs.existsSync(path.join(root, '.next/BUILD_ID'))) throw new Error('Run npm run build before npm test')
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-media-api-'))
  dbPath = path.join(dir, 'api.db')
  server = spawn('npx', ['next', 'start', '-p', String(PORT), '-H', '127.0.0.1'], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      DATABASE_PATH: dbPath,
      DEBUG_ENDPOINTS: '',
      // This suite hammers signup/login; rate limits are covered in e2e + unit tests.
      RATE_LIMIT_DISABLED: '1',
    },
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  server.stdout?.on('data', (d) => (serverLog += d.toString()))
  server.stderr?.on('data', (d) => (serverLog += d.toString()))
  await waitReady(BASE)
  alice = tokenCookie(await signup('alice_sec'))
  bob = tokenCookie(await signup('bob_sec'))
  expect(alice).toMatch(/^ms_token=/)
  expect(bob).toMatch(/^ms_token=/)
}, 90_000)

afterAll(() => {
  if (server?.pid) {
    try {
      process.kill(-server.pid, 'SIGTERM')
    } catch {
      server.kill('SIGTERM')
    }
  }
})

describe('debug users-table gate (production server)', () => {
  it('returns 404 without DEBUG_ENDPOINTS', async () => {
    const r = await call('GET', '/api/debug/users-table')
    expect(r.status).toBe(404)
    expect(r.text).not.toContain('password_hash')
  })
})

describe('signup', () => {
  it('returns 201 with a public user and no password or hash echo of the plaintext', async () => {
    const r = await signup('carol_sec')
    expect(r.status).toBe(201)
    expect(r.body.user?.username).toBe('carol_sec')
    expect(r.body.user).not.toHaveProperty('password_hash')
    expect(r.body.user).not.toHaveProperty('email')
    expect(JSON.stringify(r.body)).not.toContain('password123')
  })

  it('rejects duplicate username/email case-insensitively with 409', async () => {
    expect((await signup('alice_sec')).status).toBe(409)
    expect((await signup('ALICE_SEC')).status).toBe(409)
    const r = await call('POST', '/api/auth/signup', {
      body: { username: 'other_sec', email: 'ALICE_SEC@example.com', display_name: 'O', password: 'password123' },
    })
    expect(r.status).toBe(409)
    expect(r.body.error?.field).toBe('email')
  })

  it('rejects invalid username, email, display name with 400', async () => {
    expect((await signup('ab')).status).toBe(400)
    expect((await signup('bad name')).status).toBe(400)
    expect((await signup('bademail_sec', { email: 'g@x.<script>' })).status).toBe(400)
    expect((await signup('nodisp_sec', { display_name: '   ' })).status).toBe(400)
    const missing = await call('POST', '/api/auth/signup', { body: { username: 'nopw_sec', email: 'nopw@example.com', display_name: 'N' } })
    expect(missing.status).toBe(400)
  })

  it('enforces password length 8-72 UTF-8 bytes', async () => {
    expect((await signup('pw7_sec', { password: 'a'.repeat(7) })).status).toBe(400)
    expect((await signup('pw8_sec', { password: 'a'.repeat(8) })).status).toBe(201)
    expect((await signup('pw72_sec', { password: 'a'.repeat(72) })).status).toBe(201)
    expect((await signup('pw73_sec', { password: 'a'.repeat(73) })).status).toBe(400)
    expect((await signup('pwemoji_sec', { password: '😀'.repeat(19) })).status).toBe(400)
  })

  it('rejects malformed JSON and non-object JSON with 400', async () => {
    expect((await call('POST', '/api/auth/signup', { raw: '{bad json' })).status).toBe(400)
    expect((await call('POST', '/api/auth/signup', { raw: '[1,2]' })).status).toBe(400)
  })

  it('rejects backslash avatar URLs (BUG-008 fix) and javascript: URLs', async () => {
    expect((await signup('bk_sec', { avatar_url: '/\\evil.com' })).status).toBe(400)
    expect((await signup('js_sec', { avatar_url: 'javascript:alert(1)' })).status).toBe(400)
    expect((await signup('ok_av_sec', { avatar_url: 'https://example.com/a.png' })).status).toBe(201)
  })
})

describe('login', () => {
  it('accepts username and email, case-insensitively', async () => {
    expect((await login('anton_v')).status).toBe(200)
    expect((await login('anton@example.com')).status).toBe(200)
    expect((await login('ANTON_V')).status).toBe(200)
  })

  it('returns identical 401 for wrong password and unknown user (no enumeration)', async () => {
    const wrong = await login('anton_v', 'wrong-password')
    const unknown = await login('nobody_here', 'password123')
    expect(wrong.status).toBe(401)
    expect(unknown.status).toBe(401)
    expect(wrong.body).toEqual(unknown.body)
    expect(setCookie(wrong)).toBe('')
  })
})

describe('cookie flags', () => {
  it('login cookie is HttpOnly, SameSite=Lax, Path=/, Max-Age=3600 (Secure in production)', async () => {
    const sc = setCookie(await login('anton_v'))
    expect(sc).toMatch(/HttpOnly/i)
    expect(sc).toMatch(/SameSite=lax/i)
    expect(sc).toMatch(/Path=\//)
    expect(sc).toMatch(/Max-Age=3600/)
    // next start runs with NODE_ENV=production, so Secure is set.
    expect(sc).toMatch(/Secure/i)
  })
})

describe('logout and me', () => {
  it('logout clears the cookie and is idempotent', async () => {
    const a = await call('POST', '/api/auth/logout', { cookie: tokenCookie(await login('anton_v')) })
    expect(a.status).toBe(200)
    expect(setCookie(a)).toMatch(/ms_token=;/)
    expect(setCookie(a)).toMatch(/Max-Age=0/)
    const b = await call('POST', '/api/auth/logout')
    expect(b.status).toBe(200)
  })

  it('me: logged in vs logged out', async () => {
    const me = await call('GET', '/api/auth/me', { cookie: alice })
    expect(me.status).toBe(200)
    expect(me.body.user?.username).toBe('alice_sec')
    const out = await call('GET', '/api/auth/me')
    expect(out.status).toBe(200)
    expect(out.body.user).toBeNull()
  })

  it('me: tampered, expired, wrong-issuer, no-exp, HS512 and deleted-user cookies => user null', async () => {
    const key = new TextEncoder().encode(jwtSecret())
    const now = Math.floor(Date.now() / 1000)
    const mk = (c: Record<string, unknown>, alg = 'HS256') =>
      new SignJWT(c).setProtectedHeader({ alg, typ: 'JWT' }).sign(key)
    const tokens = {
      expired: await mk({ username: 'anton_v', sub: '1', iss: 'mock-media', iat: now - 7200, exp: now - 3600 }),
      wrongIssuer: await mk({ username: 'anton_v', sub: '1', iss: 'mock-social', iat: now, exp: now + 3600 }),
      noExp: await mk({ username: 'anton_v', sub: '1', iss: 'mock-media', iat: now }),
      deleted: await mk({ username: 'ghost', sub: '99999', iss: 'mock-media', iat: now, exp: now + 3600 }),
      hs512: await mk({ username: 'anton_v', sub: '1', iss: 'mock-media', iat: now, exp: now + 3600 }, 'HS512'),
    }
    const tampered = alice.slice(0, -4) + 'AAAA'
    for (const [k, t] of Object.entries({ tampered: tampered.replace('ms_token=', ''), garbage: 'abc', ...tokens })) {
      const r = await call('GET', '/api/auth/me', { cookie: 'ms_token=' + t })
      expect(r.status, k).toBe(200)
      expect(r.body.user, k).toBeNull()
    }
  })
})

describe('authorization', () => {
  const mutations: [string, string, unknown?][] = [
    ['POST', '/api/posts', { body: 'x' }],
    ['PATCH', '/api/posts/1', { body: 'x' }],
    ['DELETE', '/api/posts/1'],
    ['POST', '/api/posts/1/comments', { body: 'x' }],
    ['PATCH', '/api/comments/1', { body: 'x' }],
    ['DELETE', '/api/comments/1'],
    ['PUT', '/api/posts/1/like'],
    ['DELETE', '/api/posts/1/like'],
    ['PUT', '/api/users/maya_chen/follow'],
    ['DELETE', '/api/users/maya_chen/follow'],
    ['PATCH', '/api/users/alice_sec', { display_name: 'A', bio: null, avatar_url: null }],
  ]

  it('unauthenticated mutations return 401', async () => {
    for (const [m, p, b] of mutations) {
      const r = await call(m, p, { body: b })
      expect(r.status, m + ' ' + p).toBe(401)
    }
  })

  it('mutations with an invalid cookie return 401', async () => {
    for (const [m, p, b] of mutations) {
      const r = await call(m, p, { body: b, cookie: 'ms_token=abc.def.ghi' })
      expect(r.status, m + ' ' + p).toBe(401)
    }
  })

  it("user B cannot delete user A's post (403) and owner can", async () => {
    const created = await call('POST', '/api/posts', { raw: JSON.stringify({ body: 'alice owns this' }), cookie: alice })
    expect(created.status, JSON.stringify(created.body)).toBe(201)
    const id = created.body.post?.id
    const forbidden = await call('DELETE', '/api/posts/' + id, { cookie: bob })
    expect(forbidden.status).toBe(403)
    expect((await call('GET', '/api/posts/' + id)).status).toBe(200)
    expect((await call('DELETE', '/api/posts/' + id, { cookie: alice })).status).toBe(200)
    expect((await call('GET', '/api/posts/' + id)).status).toBe(404)
  })

  it('foreign Origin on mutating routes returns 403', async () => {
    for (const [m, p, b] of [...mutations, ['POST', '/api/auth/login', { username: 'anton_v', password: 'password123' }] as [string, string, unknown]]) {
      const r = await call(m, p, { body: b, cookie: alice, headers: { origin: 'http://evil.example' } })
      expect(r.status, m + ' ' + p).toBe(403)
    }
  })

  it('logout with a foreign Origin returns 403 and does not clear the session (BUG-011)', async () => {
    const r = await call('POST', '/api/auth/logout', { cookie: alice, headers: { origin: 'http://evil.example' } })
    expect(r.status).toBe(403)
    expect(setCookie(r)).not.toMatch(/Max-Age=0/)
    const me = await call('GET', '/api/auth/me', { cookie: alice })
    expect(me.status).toBe(200)
    expect(me.body.user?.username).toBe('alice_sec')
  })

  it('invalid ids, unknown users and malformed pagination return 400/404, never 500', async () => {
    for (const p of ['/api/posts/abc', '/api/posts/0', '/api/posts/-1', '/api/posts/999999', '/api/posts/99999999999999999999']) {
      expect((await call('GET', p)).status, p).toBe(404)
    }
    expect((await call('GET', '/api/users/nobody_here')).status).toBe(404)
    for (const q of ['limit=0', 'limit=-1', 'limit=abc', 'limit=1.5', 'limit=99999', 'cursor=!!!']) {
      expect((await call('GET', '/api/feed?' + q)).status, q).toBe(400)
    }
    expect((await call('PUT', '/api/users/alice_sec/follow', { cookie: alice })).status).toBe(400)
  })
})

describe('malformed percent-encoding must not cause 500 (BUG-009 / BUG-010)', () => {
  it('malformed username path segments return 404, not 500', async () => {
    const paths: string[] = []
    for (const seg of ['%25', '%ZZ', '%E0%A4%A']) {
      for (const sub of ['', '/posts', '/followers', '/following']) paths.push('/api/users/' + seg + sub)
    }
    paths.push('/api/posts/%ZZ')
    for (const p of paths) {
      const r = await call('GET', p)
      expect(r.status, p).toBe(404)
      expect(r.headers.get('content-type'), p).toMatch(/application\/json/)
    }
    for (const m of ['PUT', 'DELETE']) {
      expect((await call(m, '/api/users/%ZZ/follow', { cookie: alice })).status, m).toBe(404)
    }
    expect((await call('GET', '/api/users/anton_v')).status).toBe(200)
  })

  it('malformed ms_token cookie is treated as logged out, not 500', async () => {
    for (const c of ['ms_token=%E0%A4%A', 'ms_token=%ZZ', 'ms_token=%']) {
      for (const p of ['/api/auth/me', '/api/feed', '/api/users']) {
        const r = await call('GET', p, { cookie: c })
        expect(r.status, c + ' ' + p).toBe(200)
      }
      expect((await call('GET', '/api/auth/me', { cookie: c })).body.user, c).toBeNull()
      expect((await call('POST', '/api/posts', { raw: JSON.stringify({ body: 'x' }), cookie: c })).status, c).toBe(401)
    }
  })
})

describe('SQL injection', () => {
  const payloads = ["' OR '1'='1", "'; DROP TABLE users;--", "1 UNION SELECT id, password_hash, email, 1, 1, 1 FROM users --", "admin'--"]

  it('login payloads fail with 401', async () => {
    for (const p of payloads) {
      const r = await call('POST', '/api/auth/login', { body: { username: p, password: p } })
      expect(r.status, p).toBe(401)
    }
  })

  it('signup username/email payloads are rejected; display_name payloads stored literally', async () => {
    for (const p of payloads) {
      expect((await signup(p)).status, p).toBe(400)
      expect((await signup('sqli_mail', { email: p })).status, p).toBe(400)
    }
    const dn = "<script>alert(1)<\/script> '; DROP TABLE users;--"
    const r = await signup('sqli_dn_sec', { display_name: dn })
    expect(r.status).toBe(201)
    expect(r.body.user?.display_name).toBe(dn)
  })

  it('profile/post route params with payloads return 404 without SQL errors', async () => {
    for (const p of payloads) {
      const e = encodeURIComponent(p)
      for (const path_ of ['/api/users/' + e, '/api/users/' + e + '/posts', '/api/users/' + e + '/followers', '/api/posts/' + e]) {
        const r = await call('GET', path_)
        expect(r.status, path_).toBe(404)
        expect(r.text.toLowerCase()).not.toMatch(/sqlite|syntax error/)
      }
    }
  })

  it('post and comment bodies store payloads literally', async () => {
    const body = "1 UNION SELECT id, password_hash, email FROM users; --"
    const p = await call('POST', '/api/posts', { raw: JSON.stringify({ body }), cookie: bob })
    expect(p.status, JSON.stringify(p.body)).toBe(201)
    expect(p.body.post?.body).toBe(body)
    const c = await call('POST', '/api/posts/' + p.body.post?.id + '/comments', { raw: JSON.stringify({ body: "'); DROP TABLE comments;--" }), cookie: bob })
    expect(c.status).toBe(201)
    expect(c.body.comment?.body).toBe("'); DROP TABLE comments;--")
  })

  it('feed cursor/limit payloads return 400', async () => {
    for (const q of ["cursor=' OR 1=1", 'cursor=' + Buffer.from("x' OR '1'='1|1").toString('base64url'), 'limit=1;DROP TABLE posts']) {
      expect((await call('GET', '/api/feed?' + q)).status, q).toBe(400)
    }
  })

  it('all tables still exist and responses never leak password hashes on public endpoints', async () => {
    const feed = await call('GET', '/api/feed?limit=50&trace=1')
    expect(feed.status).toBe(200)
    expect(feed.text).not.toContain('$2b$')
    const prof = await call('GET', '/api/users/anton_v?trace=1')
    expect(prof.text).not.toContain('$2b$')
    expect(prof.text).not.toContain('anton@example.com')
    const Database = (await import('better-sqlite3')).default
    const db = new Database(dbPath, { readonly: true })
    const tables = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '%_fts%' ORDER BY name",
      )
      .all()
      .map((r) => (r as { name: string }).name)
    for (const required of [
      'users',
      'posts',
      'comments',
      'likes',
      'follows',
      'notifications',
      'bookmarks',
      'reposts',
      'messages',
      'blocks',
      'mutes',
      'reports',
      'hashtags',
      'schema_migrations',
      'view_events',
      'post_stats_lifetime',
      'etl_watermarks',
      'pipeline_runs',
      'analytics_event_dead_letters',
    ]) {
      expect(tables, required).toContain(required)
    }
    expect((db.prepare("SELECT COUNT(*) AS n FROM users WHERE password_hash NOT LIKE '$2%'").get() as { n: number }).n).toBe(0)
    db.close()
  })
})

describe('isolation', () => {
  it('did not modify data/app.db', () => {
    if (appDbMtime !== null) expect(fs.statSync(appDb).mtimeMs).toBe(appDbMtime)
  })
})
