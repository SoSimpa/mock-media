import { test, expect, type Page, type APIRequestContext } from '@playwright/test'

const DEMO_PASSWORD = 'password123'
const uniq = () => 'e2e_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)

async function uiLogin(page: Page, username: string, password = DEMO_PASSWORD) {
  await page.goto('/login')
  const form = page.getByTestId('login-form')
  await form.locator('input[name=username]').fill(username)
  await form.locator('input[name=password]').fill(password)
  await form.getByRole('button', { name: 'Log in' }).click()
}

async function uiSignup(page: Page, username: string, extra: { email?: string; password?: string } = {}) {
  await page.goto('/signup')
  const form = page.getByTestId('signup-form')
  await form.locator('input[name=display_name]').fill('E2E ' + username)
  await form.locator('input[name=username]').fill(username)
  await form.locator('input[name=email]').fill(extra.email ?? username + '@example.com')
  await form.locator('input[name=password]').fill(extra.password ?? DEMO_PASSWORD)
  await form.getByRole('button', { name: 'Sign up' }).click()
}

async function apiSignup(request: APIRequestContext, username: string) {
  const r = await request.post('/api/auth/signup', {
    data: { username, email: username + '@example.com', display_name: 'E2E ' + username, password: DEMO_PASSWORD },
  })
  expect(r.status()).toBe(201)
  return r
}

async function loginAs(page: Page, username: string) {
  await uiLogin(page, username)
  await expect(page.getByRole('button', { name: /Continue to feed/ })).toBeVisible()
  await page.goto('/feed')
  await expect(page.getByTestId('logout')).toBeVisible()
}

test.describe('navigation and auth', () => {
  test('home redirects to /feed and feed renders posts', async ({ page }) => {
    await page.goto('/')
    await expect(page).toHaveURL(/\/feed$/)
    await expect(page.getByTestId('post-card').first()).toBeVisible()
  })

  test('signup creates an account, sets an HttpOnly cookie, and redirects to feed', async ({ page, context }) => {
    const u = uniq()
    await uiSignup(page, u)
    await expect(page).toHaveURL(/\/feed$/, { timeout: 10_000 })
    await expect(page.getByTestId('logout')).toBeVisible()
    const cookie = (await context.cookies()).find((c) => c.name === 'ms_token')
    expect(cookie, 'ms_token cookie stored by Chromium over http://127.0.0.1').toBeTruthy()
    expect(cookie!.httpOnly).toBe(true)
    expect(cookie!.sameSite).toBe('Lax')
    expect(cookie!.path).toBe('/')
    // Secure is set by the production server; Chromium still stores it because 127.0.0.1 is a trustworthy origin.
    expect(cookie!.secure).toBe(true)
    expect(await page.evaluate(() => document.cookie)).not.toContain('ms_token')
  })

  test('duplicate signup shows an error', async ({ page }) => {
    await uiSignup(page, 'anton_v', { email: 'dup_' + uniq() + '@example.com' })
    await expect(page.locator('p[role=alert]')).toBeVisible()
    await expect(page).toHaveURL(/\/signup$/)
  })

  test('login succeeds, session persists across reload, logout clears it', async ({ page, context }) => {
    await uiLogin(page, 'anton_v')
    await expect(page.getByRole('button', { name: /Continue to feed/ })).toBeVisible()
    await page.goto('/feed')
    await expect(page.getByTestId('logout')).toBeVisible()
    await page.reload()
    await expect(page.getByTestId('logout')).toBeVisible()
    await page.getByTestId('logout').click()
    await expect(page).toHaveURL(/\/login$/)
    expect((await context.cookies()).find((c) => c.name === 'ms_token' && c.value)).toBeFalsy()
    await page.goto('/feed')
    await expect(page.getByTestId('logout')).toHaveCount(0)
    await expect(page.getByTestId('composer')).toHaveCount(0)
  })

  test('invalid login shows the generic error and does not log in', async ({ page }) => {
    await uiLogin(page, 'anton_v', 'wrong-password')
    await expect(page.locator('p[role=alert]')).toHaveText(/Invalid username or password/)
    await uiLogin(page, 'no_such_user_zz', 'wrong-password')
    await expect(page.locator('p[role=alert]')).toHaveText(/Invalid username or password/)
    await expect(page.getByTestId('logout')).toHaveCount(0)
  })

  test('login works with email', async ({ page }) => {
    await uiLogin(page, 'anton@example.com')
    await expect(page.getByRole('button', { name: /Continue to feed/ })).toBeVisible()
  })
})

test.describe('posts, likes, comments', () => {
  test('create a post via /compose, see it in feed and on its detail page', async ({ page }) => {
    const u = uniq()
    await apiSignup(page.request, u)
    await loginAs(page, u)
    const text = 'compose post ' + u
    await page.goto('/compose')
    await page.getByTestId('composer').getByLabel('Post body').fill(text)
    await page.getByTestId('composer').getByRole('button', { name: 'Post' }).click()
    await expect(page).toHaveURL(/\/feed$/)
    const card = page.getByTestId('post-card').filter({ hasText: text })
    await expect(card).toBeVisible()
    await card.getByText(text).click()
    await expect(page).toHaveURL(/\/post\/\d+$/)
    await expect(page.getByTestId('post-card')).toContainText(text)
  })

  test('empty / whitespace post cannot be submitted', async ({ page }) => {
    await loginAs(page, 'anton_v')
    const composer = page.getByTestId('composer')
    await expect(composer.getByRole('button', { name: 'Post' })).toBeDisabled()
    await composer.getByLabel('Post body').fill('    ')
    await expect(composer.getByRole('button', { name: 'Post' })).toBeDisabled()
  })

  test('like / unlike toggles and persists across reload', async ({ page }) => {
    const u = uniq()
    await apiSignup(page.request, u)
    await loginAs(page, u)
    // A brand-new user's feed only shows their own posts, so create one to like.
    const created = await page.request.post('/api/posts', { data: { body: 'like target ' + u } })
    expect(created.status()).toBe(201)
    await page.goto('/feed')
    const card = page.getByTestId('post-card').filter({ hasText: 'like target ' + u })
    await expect(card).toBeVisible()
    const like = card.getByTestId('like-button')
    const before = (await like.getAttribute('aria-pressed')) === 'true'
    const count0 = Number((await like.innerText()).trim())
    await like.click()
    await expect(like).toHaveAttribute('aria-pressed', String(!before))
    await expect(like).toHaveText(String(count0 + (before ? -1 : 1)))
    await page.reload()
    const like2 = card.getByTestId('like-button')
    await expect(like2).toHaveAttribute('aria-pressed', String(!before))
    await like2.click()
    await expect(like2).toHaveAttribute('aria-pressed', String(before))
    await page.reload()
    await expect(card.getByTestId('like-button')).toHaveAttribute('aria-pressed', String(before))
  })

  test('comment on a post detail page appears and persists', async ({ page }) => {
    const u = uniq()
    await apiSignup(page.request, u)
    await loginAs(page, u)
    await page.goto('/post/1')
    const text = 'comment ' + u
    await page.getByTestId('comment-form').getByLabel('Comment').fill(text)
    await page.getByTestId('comment-form').getByRole('button', { name: /^(Comment|Reply)$/ }).click()
    await expect(page.getByTestId('comment').filter({ hasText: text })).toBeVisible()
    await page.reload()
    await expect(page.getByTestId('comment').filter({ hasText: text })).toBeVisible()
  })

  test('threaded replies: API supports parent_comment_id (UI has no reply-to-comment control)', async ({ page }) => {
    const u = uniq()
    await apiSignup(page.request, u)
    const parent = await page.request.post('/api/posts/1/comments', { data: { body: 'parent ' + u } })
    expect(parent.status()).toBe(201)
    const pid = (await parent.json()).comment.id
    const reply = await page.request.post('/api/posts/1/comments', { data: { body: 'child ' + u, parent_comment_id: pid } })
    expect(reply.status()).toBe(201)
    expect((await reply.json()).comment.parent_comment_id).toBe(pid)
    await page.goto('/post/1')
    await expect(page.getByTestId('comment').filter({ hasText: 'child ' + u })).toBeVisible()
  })

  test('owner can delete own post (UI); another user sees no delete control and gets 403', async ({ page, browser }) => {
    const a = uniq()
    const b = uniq()
    await apiSignup(page.request, a)
    const created = await page.request.post('/api/posts', { data: { body: 'delete me ' + a } })
    expect(created.status()).toBe(201)
    const id = (await created.json()).post.id

    const ctxB = await browser.newContext()
    await apiSignup(ctxB.request, b)
    expect((await ctxB.request.delete('/api/posts/' + id)).status()).toBe(403)
    await ctxB.close()

    await loginAs(page, b)
    await page.goto('/post/' + id)
    await expect(page.getByTestId('post-card')).toContainText('delete me ' + a)
    await expect(page.getByRole('button', { name: /delete/i })).toHaveCount(0)

    expect((await page.request.delete('/api/posts/' + id)).status()).toBe(403)
    await loginAs(page, a)
    await page.goto('/post/' + id)
    const card = page.getByTestId('post-card').filter({ hasText: 'delete me ' + a })
    await card.getByTestId('delete-post').click()
    await page.getByTestId('confirm-dialog').getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(page.getByTestId('post-deleted')).toBeVisible()
    expect((await page.request.get('/api/posts/' + id)).status()).toBe(404)
    await page.goto('/feed')
    await expect(page.getByTestId('post-card').filter({ hasText: 'delete me ' + a })).toHaveCount(0)
  })
})

test.describe('profiles and follows', () => {
  test('profile page renders and follow / unfollow persists across reload', async ({ page }) => {
    const u = uniq()
    await apiSignup(page.request, u)
    await loginAs(page, u)
    await page.goto('/profile/maya_chen')
    await expect(page.getByTestId('profile-header')).toContainText('@maya_chen')
    const btn = page.getByTestId('follow-button')
    const initial = (await btn.innerText()).trim()
    await btn.click()
    const toggled = initial === 'Follow' ? 'Following' : 'Follow'
    await expect(btn).toHaveText(toggled)
    await page.reload()
    await expect(page.getByTestId('follow-button')).toHaveText(toggled)
    await page.getByTestId('follow-button').click()
    await expect(page.getByTestId('follow-button')).toHaveText(initial)
    await page.reload()
    await expect(page.getByTestId('follow-button')).toHaveText(initial)
  })

  test('own profile shows "This is you" and no follow button; unknown profile shows not found', async ({ page }) => {
    await loginAs(page, 'anton_v')
    await page.goto('/profile/anton_v')
    await expect(page.getByText('This is you')).toBeVisible()
    await expect(page.getByTestId('follow-button')).toHaveCount(0)
    await page.goto('/profile/nobody_here_zz')
    await expect(page.getByText(/not found/)).toBeVisible()
  })
})

test.describe('traces and auth UX', () => {
  test('like and follow API responses include real INSERT/DELETE traces', async ({ page }) => {
    const u = uniq()
    await apiSignup(page.request, u)
    await loginAs(page, u)
    const created = await page.request.post('/api/posts', { data: { body: 'trace like ' + u } })
    expect(created.status()).toBe(201)
    const id = (await created.json()).post.id

    const like = await page.request.put('/api/posts/' + id + '/like')
    expect(like.status()).toBe(200)
    const likeBody = await like.json()
    expect(likeBody.trace?.[0]?.sql).toMatch(/INSERT INTO likes/)
    expect(JSON.stringify(likeBody.trace)).not.toMatch(/reconstructed|illustrative/i)

    const unlike = await page.request.delete('/api/posts/' + id + '/like')
    expect(unlike.status()).toBe(200)
    expect((await unlike.json()).trace?.[0]?.sql).toMatch(/DELETE FROM likes/)

    const follow = await page.request.put('/api/users/maya_chen/follow')
    expect(follow.status()).toBe(200)
    expect((await follow.json()).trace?.[0]?.sql).toMatch(/INSERT INTO follows/)
  })

  test('delete post returns CASCADE counts; comment returns recursive CTE trace', async ({ page }) => {
    const u = uniq()
    await apiSignup(page.request, u)
    await loginAs(page, u)
    const created = await page.request.post('/api/posts', { data: { body: 'cascade ' + u } })
    const id = (await created.json()).post.id
    await page.request.put('/api/posts/' + id + '/like')
    const c1 = await page.request.post('/api/posts/' + id + '/comments', { data: { body: 'parent ' + u } })
    expect(c1.status()).toBe(201)
    const c1Body = await c1.json()
    expect(c1Body.trace?.some((t: { sql: string }) => /WITH RECURSIVE/i.test(t.sql))).toBe(true)
    const pid = c1Body.comment.id
    await page.request.post('/api/posts/' + id + '/comments', { data: { body: 'child ' + u, parent_comment_id: pid } })

    const del = await page.request.delete('/api/posts/' + id)
    expect(del.status()).toBe(200)
    const delBody = await del.json()
    expect(delBody.ok).toBe(true)
    const cascade = delBody.trace?.find((t: { label: string }) => /CASCADE/i.test(t.label))
    expect(cascade?.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ table: 'likes', rows_removed: 1 }),
        expect.objectContaining({ table: 'comments', rows_removed: 2 }),
      ]),
    )
  })

  test('comments GET?trace=1 uses recursive CTE', async ({ page }) => {
    const r = await page.request.get('/api/posts/1/comments?trace=1')
    expect(r.status()).toBe(200)
    const body = await r.json()
    const sql = Array.isArray(body.trace) ? body.trace[0]?.sql : body.trace?.sql
    expect(sql).toMatch(/WITH RECURSIVE/)
  })

  test('expired JWT shows session-expired banner and clear API message', async ({ page, context }) => {
    // Minimal expired JWT (signature need not verify for cookie presence; server verify marks expired).
    // Use a previously valid shape signed with wrong timing via login then overwrite cookie.
    await uiLogin(page, 'anton_v')
    await expect(page.getByRole('button', { name: /Continue to feed/ })).toBeVisible()

    // Build an expired token the same way the unit tests do — call inspect after setting a forged cookie.
    // For E2E we set a clearly expired cookie payload the server will reject as expired when signed properly.
    const login = await page.request.post('/api/auth/login', {
      data: { username: 'anton_v', password: DEMO_PASSWORD },
    })
    expect(login.status()).toBe(200)

    // Replace cookie with an expired but well-formed token from a short-lived mint via API is hard;
    // instead hit a write with an expired token crafted in the browser context using a helper endpoint isn't available.
    // Use page.evaluate + document won't work (httpOnly). Set cookie via Playwright with an expired jose token.
    const { SignJWT } = await import('jose')
    const secret = process.env.JWT_SECRET
    // Prefer reading from .env.local when the webServer did not export JWT_SECRET into the test process.
    let key = secret
    if (!key) {
      const fs = await import('node:fs')
      const path = await import('node:path')
      const env = fs.readFileSync(path.resolve(__dirname, '../../.env.local'), 'utf8')
      const line = env.split('\n').find((l) => l.startsWith('JWT_SECRET='))
      key = line?.slice('JWT_SECRET='.length).trim().replace(/^["']|["']$/g, '')
    }
    expect(key && key.length >= 32).toBeTruthy()
    const now = Math.floor(Date.now() / 1000)
    const token = await new SignJWT({ username: 'anton_v', tv: 0 })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject('1')
      .setIssuer('mock-media')
      .setIssuedAt(now - 7200)
      .setExpirationTime(now - 60)
      .sign(new TextEncoder().encode(key!))

    await context.addCookies([
      { name: 'ms_token', value: token, domain: '127.0.0.1', path: '/', httpOnly: true, sameSite: 'Lax' },
    ])

    const denied = await page.request.post('/api/posts', { data: { body: 'should fail' } })
    expect(denied.status()).toBe(401)
    const err = await denied.json()
    expect(err.error.message).toMatch(/session has expired/i)

    await page.goto('/feed')
    await expect(page.getByTestId('session-expired-banner')).toBeVisible()
    await expect(page.getByTestId('session-expired-banner')).toContainText(/log in again/i)
  })

  test('login rate limit returns 429 after too many attempts', async ({ page }) => {
    // Playwright webServer sets RATE_LIMIT_DISABLED=1 so the full suite can log in freely.
    // Behavior is covered by tests/unit/traces-auth-ux.test.ts; keep this as a live check when limits are on.
    test.skip(process.env.RATE_LIMIT_DISABLED === '1', 'RATE_LIMIT_DISABLED=1 in e2e webServer')
    let lastStatus = 0
    for (let i = 0; i < 25; i++) {
      const r = await page.request.post('/api/auth/login', {
        data: { username: 'anton_v', password: 'wrong-password-' + i },
        headers: { 'x-forwarded-for': '203.0.113.50' },
      })
      lastStatus = r.status()
      if (lastStatus === 429) break
    }
    expect(lastStatus).toBe(429)
    const body = await (
      await page.request.post('/api/auth/login', {
        data: { username: 'anton_v', password: 'wrong' },
        headers: { 'x-forwarded-for': '203.0.113.50' },
      })
    ).json()
    expect(body.error?.code).toBe('RATE_LIMITED')
  })
})

test.describe('XSS', () => {
  test('script payloads in posts and comments render as escaped text', async ({ page }) => {
    const u = uniq()
    await apiSignup(page.request, u)
    await loginAs(page, u)
    const payload = '<script>window.__xss=1<\/script><img src=x onerror="window.__xss=2">'
    let dialogs = 0
    page.on('dialog', (d) => {
      dialogs++
      void d.dismiss()
    })

    await page.goto('/compose')
    await page.getByTestId('composer').getByLabel('Post body').fill(payload)
    await page.getByTestId('composer').getByRole('button', { name: 'Post' }).click()
    await expect(page).toHaveURL(/\/feed$/)
    const card = page.getByTestId('post-card').filter({ hasText: 'window.__xss=1' })
    await expect(card).toBeVisible()
    await expect(card).toContainText(payload)
    await card.getByText(payload).click()
    await expect(page).toHaveURL(/\/post\/\d+$/)

    await page.getByTestId('comment-form').getByLabel('Comment').fill(payload)
    await page.getByTestId('comment-form').getByRole('button', { name: /^(Comment|Reply)$/ }).click()
    const c = page.getByTestId('comment').filter({ hasText: 'window.__xss=1' })
    await expect(c).toBeVisible()
    await expect(c).toContainText(payload)
    await page.reload()
    await expect(page.getByTestId('comment').filter({ hasText: 'window.__xss=1' })).toContainText(payload)

    expect(await page.locator('img[src="x"]').count()).toBe(0)
    expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined()
    expect(dialogs).toBe(0)

    await page.goto('/feed')
    await expect(page.getByTestId('post-card').filter({ hasText: 'window.__xss=1' }).first()).toContainText(payload)
    expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined()
  })
})
