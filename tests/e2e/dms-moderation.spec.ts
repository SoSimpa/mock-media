import { test, expect, type Page, type APIRequestContext } from '@playwright/test'

const DEMO_PASSWORD = 'password123'
const uniq = () => 'e2e_dm_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)

async function uiLogin(page: Page, username: string, password = DEMO_PASSWORD) {
  await page.goto('/login')
  const form = page.getByTestId('login-form')
  await form.locator('input[name=username]').fill(username)
  await form.locator('input[name=password]').fill(password)
  await form.getByRole('button', { name: 'Log in' }).click()
}

async function apiSignup(request: APIRequestContext, username: string) {
  const r = await request.post('/api/auth/signup', {
    data: {
      username,
      email: username + '@example.com',
      display_name: 'E2E ' + username,
      password: DEMO_PASSWORD,
    },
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

test.describe('direct messages', () => {
  test('start DM from messages page, send, and see under-the-hood SQL', async ({ page }) => {
    const a = uniq()
    const b = uniq()
    await apiSignup(page.request, a)
    await apiSignup(page.request, b)
    await loginAs(page, a)

    await page.goto('/messages')
    await page.getByTestId('start-dm-username').fill(b)
    await page.getByTestId('start-dm-form').getByRole('button', { name: 'Message' }).click()
    await expect(page).toHaveURL(/\/messages\/\d+/)
    await expect(page.getByTestId('dm-header')).toContainText(b)

    await page.getByTestId('dm-compose').locator('input[name=body]').fill('hi from e2e ' + a)
    await page.getByTestId('dm-compose').getByRole('button', { name: 'Send' }).click()
    await expect(page.getByTestId('dm-message').filter({ hasText: 'hi from e2e ' + a })).toBeVisible()

    // sendMessage opens Under the Hood with the mutation traces
    await expect(page.getByTestId('hood-header-toggle')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText(/INSERT INTO messages/i).first()).toBeVisible()
  })

  test('seeded anton_v ↔ maya_chen thread is visible after login', async ({ page }) => {
    await loginAs(page, 'anton_v')
    await page.goto('/messages')
    const row = page.getByTestId('conversation-row').filter({ hasText: 'maya_chen' })
    await expect(row).toBeVisible()
    await row.click()
    await expect(page.getByTestId('dm-thread')).toBeVisible()
    await expect(page.getByTestId('dm-message').first()).toBeVisible()
  })
})

test.describe('moderation', () => {
  test('mute and block from profile with SQL traces', async ({ page }) => {
    const u = uniq()
    await apiSignup(page.request, u)
    await loginAs(page, u)

    await page.goto('/profile/maya_chen')
    await expect(page.getByTestId('moderation-controls')).toBeVisible()

    // API traces (Under the Hood drawer can clip long SQL below the fold)
    const muteRes = await page.request.put('/api/users/maya_chen/mute')
    expect(muteRes.status()).toBe(200)
    const muteBody = await muteRes.json()
    expect(muteBody.is_muted_by_me).toBe(true)
    expect(JSON.stringify(muteBody.trace)).toMatch(/INSERT INTO mutes/i)

    await page.reload()
    await expect(page.getByTestId('mute-button')).toHaveText('Unmute')
    await expect(page.getByText(/Muted in your feed/)).toBeVisible()

    const blockRes = await page.request.put('/api/users/maya_chen/block')
    expect(blockRes.status()).toBe(200)
    const blockBody = await blockRes.json()
    expect(blockBody.is_blocked_by_me).toBe(true)
    expect(JSON.stringify(blockBody.trace)).toMatch(/INSERT INTO blocks/i)

    await page.reload()
    await expect(page.getByTestId('block-button')).toHaveText('Unblock')
    await expect(page.getByText(/You blocked this account/)).toBeVisible()
    await expect(page.getByText(/Posts are hidden while a block/)).toBeVisible()

    const unblock = await page.request.delete('/api/users/maya_chen/block')
    expect(unblock.status()).toBe(200)
    await page.reload()
    await expect(page.getByTestId('block-button')).toHaveText('Block')
  })

  test('report post from feed card', async ({ page }) => {
    const u = uniq()
    await apiSignup(page.request, u)
    await loginAs(page, u)
    await page.goto('/feed')
    await page.getByTestId('feed-tab-for-you').click()
    const reportable = page.getByTestId('post-card').filter({ has: page.getByTestId('report-button') }).first()
    await expect(reportable).toBeVisible()
    await reportable.getByTestId('report-button').click()
    await reportable.getByTestId('report-form').locator('textarea[name=reason]').fill('E2E report reason')
    await reportable.getByTestId('report-form').getByRole('button', { name: 'Submit report' }).click()
    await expect(reportable.getByTestId('report-thanks')).toBeVisible()
    await expect(page.getByText(/INSERT INTO reports/i).first()).toBeVisible()
  })

  test('Message button on profile opens a conversation', async ({ page }) => {
    const u = uniq()
    await apiSignup(page.request, u)
    await loginAs(page, u)
    await page.goto('/profile/priya_shah')
    await page.getByTestId('message-button').click()
    await expect(page).toHaveURL(/\/messages\/\d+/)
    await expect(page.getByTestId('dm-header')).toContainText('priya_shah')
  })
})
