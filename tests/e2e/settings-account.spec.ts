import { test, expect, type Page } from '@playwright/test'

const DEMO_PASSWORD = 'password123'
const STRONG = 'Password123!'

async function uiLogin(page: Page, username: string, password = DEMO_PASSWORD) {
  await page.goto('/login')
  const form = page.getByTestId('login-form')
  await form.locator('input[name=username]').fill(username)
  await form.locator('input[name=password]').fill(password)
  await form.locator('button[type=submit]').click()
  await expect(page.getByTestId('login-jwt-state')).toHaveText('valid', { timeout: 15_000 })
}

async function apiSignup(page: Page, username: string) {
  const res = await page.request.post('/api/auth/signup', {
    data: {
      username,
      email: username + '@example.com',
      display_name: 'E2E ' + username,
      password: DEMO_PASSWORD,
    },
  })
  expect(res.ok()).toBeTruthy()
}

test.describe('settings account + recovery + appearance', () => {
  test('login links to forgot password/username', async ({ page }) => {
    await page.goto('/login')
    await expect(page.getByTestId('forgot-password-link')).toBeVisible()
    await expect(page.getByTestId('forgot-username-link')).toBeVisible()
  })

  test('appearance prefs set cookie and apply data attributes', async ({ page }) => {
    await page.goto('/settings/appearance')
    await expect(page.getByTestId('appearance-settings')).toBeVisible()
    await page.getByTestId('theme-dark').click()
    await expect(page.locator('html')).toHaveClass(/dark/)
    await page.getByTestId('text-size-l').click()
    await page.getByTestId('reduced-motion').check()
    await page.getByTestId('high-contrast').check()
    await page.getByTestId('density-compact').click()

    await expect(page.locator('html')).toHaveAttribute('data-text-size', 'l')
    await expect(page.locator('html')).toHaveAttribute('data-density', 'compact')
    await expect(page.locator('html')).toHaveClass(/reduced-motion/)
    await expect(page.locator('html')).toHaveClass(/high-contrast/)

    await expect
      .poll(async () => {
        const cookies = await page.context().cookies()
        const prefs = cookies.find((c) => c.name === 'mm_prefs')
        return prefs ? decodeURIComponent(prefs.value) : ''
      })
      .toContain('theme=dark')
  })

  test('change username requires password and updates session', async ({ page }) => {
    const u = 'set_user_' + Date.now().toString(36)
    await apiSignup(page, u)
    await uiLogin(page, u)
    await page.goto('/settings/account')
    await page.getByTestId('change-username-form').locator('input[name=username]').fill(u + '_x')
    await page.getByTestId('change-username-form').locator('input[name=password]').fill(DEMO_PASSWORD)
    await page.getByTestId('change-username-form').locator('button[type=submit]').click()
    await expect(page.getByText(/Username updated/i)).toBeVisible({ timeout: 10_000 })
    const me = await page.request.get('/api/auth/me')
    const body = await me.json()
    expect(body.user.username).toBe(u + '_x')
  })

  test('change password bumps token_version and invalidates other cookie', async ({ browser }) => {
    const u = 'set_pw_' + Date.now().toString(36)
    const ctxA = await browser.newContext()
    const pageA = await ctxA.newPage()
    await apiSignup(pageA, u)
    await uiLogin(pageA, u)

    // Second session
    const ctxB = await browser.newContext()
    const pageB = await ctxB.newPage()
    await uiLogin(pageB, u)
    const meB1 = await pageB.request.get('/api/auth/me')
    expect((await meB1.json()).user?.username).toBe(u)

    await pageA.goto('/settings/account')
    await pageA.getByTestId('change-password-form').locator('input[name=current_password]').fill(DEMO_PASSWORD)
    await pageA.getByTestId('change-password-form').locator('input[name=new_password]').fill(STRONG)
    await pageA.getByTestId('change-password-form').locator('button[type=submit]').click()
    await expect(pageA.getByText(/Password updated/i)).toBeVisible({ timeout: 15_000 })

    // Session B should be logged out (stale tv)
    const meB2 = await pageB.request.get('/api/auth/me')
    expect((await meB2.json()).user).toBeNull()

    // Session A still valid with new cookie
    const meA = await pageA.request.get('/api/auth/me')
    expect((await meA.json()).user?.username).toBe(u)

    await ctxA.close()
    await ctxB.close()
  })

  test('forgot password → outbox → reset (no enumeration)', async ({ page }) => {
    const u = 'set_reset_' + Date.now().toString(36)
    await apiSignup(page, u)

    await page.goto('/forgot-password')
    await page.getByTestId('forgot-password-form').locator('input[name=email]').fill(u + '@example.com')
    await page.getByTestId('forgot-password-form').locator('button[type=submit]').click()
    await expect(page.getByTestId('forgot-password-message')).toContainText(/If an account matches/i)

    // Unknown email: same message
    await page.getByTestId('forgot-password-form').locator('input[name=email]').fill('no-such-' + u + '@example.com')
    await page.getByTestId('forgot-password-form').locator('button[type=submit]').click()
    await expect(page.getByTestId('forgot-password-message')).toContainText(/If an account matches/i)

    await page.goto('/dev/outbox')
    await expect(page.getByTestId('outbox-list')).toBeVisible()
    const msg = page.getByTestId('outbox-message').filter({ hasText: u + '@example.com' }).first()
    await expect(msg).toBeVisible({ timeout: 10_000 })
    const body = await msg.locator('pre').innerText()
    const m = body.match(/\/reset-password\?token=([^\s]+)/)
    expect(m?.[1]).toBeTruthy()
    const token = decodeURIComponent(m![1])

    await page.goto('/reset-password?token=' + encodeURIComponent(token))
    await page.getByTestId('reset-password-form').locator('input[name=new_password]').fill(STRONG)
    await page.getByTestId('reset-password-form').locator('button[type=submit]').click()
    await expect(page).toHaveURL(/\/feed/, { timeout: 15_000 })

    // Old password fails; new works
    await page.request.post('/api/auth/logout')
    const bad = await page.request.post('/api/auth/login', {
      data: { username: u, password: DEMO_PASSWORD },
    })
    expect(bad.status()).toBe(401)
    const good = await page.request.post('/api/auth/login', {
      data: { username: u, password: STRONG },
    })
    expect(good.ok()).toBeTruthy()
  })

  test('forgot username emails username via outbox', async ({ page }) => {
    const u = 'set_fun_' + Date.now().toString(36)
    await apiSignup(page, u)
    await page.goto('/forgot-username')
    await page.getByTestId('forgot-username-form').locator('input[name=email]').fill(u + '@example.com')
    await page.getByTestId('forgot-username-form').locator('button[type=submit]').click()
    await expect(page.getByTestId('forgot-username-message')).toContainText(/If an account matches/i)

    await page.goto('/dev/outbox')
    const msg = page.getByTestId('outbox-message').filter({ hasText: 'forgot_username' }).filter({ hasText: u }).first()
    await expect(msg).toBeVisible({ timeout: 10_000 })
    await expect(msg).toContainText('Username: ' + u)
  })

  test('learn secure-reset lesson exists', async ({ page }) => {
    await page.goto('/learn/secure-reset')
    await expect(page.getByRole('heading', { name: /Secure password reset/i })).toBeVisible()
  })
})
