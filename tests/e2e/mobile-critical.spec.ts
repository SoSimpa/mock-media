/**
 * Critical flows at a phone viewport (Pixel 5 via Playwright `mobile-chrome` project).
 * Desktop suite excludes this file; this project matches only this file.
 */
import { test, expect, type Page, type APIRequestContext } from '@playwright/test'

const DEMO_PASSWORD = 'password123'
const uniq = () => 'e2e_m_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)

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

test.describe('mobile critical flows', () => {
  test('bottom nav is visible; desktop header nav is not', async ({ page }) => {
    await page.goto('/feed')
    await expect(page.getByTestId('mobile-nav')).toBeVisible()
    await expect(page.getByTestId('mobile-nav-feed')).toBeVisible()
    await expect(page.getByTestId('mobile-nav-search')).toBeVisible()
    // Desktop mid-header links stay md:flex / hidden on phone.
    await expect(page.locator('header nav').getByRole('link', { name: 'Feed' })).toBeHidden()
  })

  test('login → feed tabs → compose → search via bottom nav', async ({ page }) => {
    const u = uniq()
    await apiSignup(page.request, u)
    await loginAs(page, u)

    await expect(page.getByTestId('mobile-nav')).toBeVisible()
    await expect(page.getByTestId('mobile-nav-feed')).toBeVisible()
    await expect(page.getByTestId('mobile-nav-alerts')).toBeVisible()
    await expect(page.getByTestId('mobile-nav-dms')).toBeVisible()
    await expect(page.getByTestId('mobile-nav-compose')).toBeVisible()
    await expect(page.getByTestId('mobile-nav-saved')).toBeVisible()

    await expect(page.getByTestId('feed-tabs')).toBeVisible()
    await page.getByTestId('feed-tab-for-you').click()
    await expect(page.getByTestId('feed-tab-for-you')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('post-card').first()).toBeVisible()

    await page.getByTestId('mobile-nav-compose').click()
    await expect(page).toHaveURL(/\/compose/)
    const body = 'mobile compose ' + u
    const composer = page.getByTestId('composer')
    await composer.getByLabel('Post body').fill(body)
    await composer.getByRole('button', { name: 'Post' }).click()
    await expect(page).toHaveURL(/\/feed/, { timeout: 10_000 })
    await expect(page.getByTestId('post-card').filter({ hasText: body }).first()).toBeVisible()

    await page.getByTestId('mobile-nav-search').click()
    await expect(page).toHaveURL(/\/search/)
    await expect(page.getByTestId('search-form')).toBeVisible()
    await page.getByTestId('search-input').fill(u)
    await page.getByTestId('search-submit').click()
    await expect(page.getByTestId('search-users')).toContainText(u)
  })

  test('notifications and DMs reachable from bottom nav', async ({ page }) => {
    // Fresh accounts so the unread badge is deterministic (desktop suite may clear seed unread).
    const u = uniq()
    const follower = uniq()
    await apiSignup(page.request, u)
    await apiSignup(page.request, follower)

    await loginAs(page, follower)
    expect((await page.request.put('/api/users/' + u + '/follow')).status()).toBe(200)

    await page.context().clearCookies()
    await loginAs(page, u)
    await expect(page.getByTestId('mobile-nav')).toBeVisible()
    await expect(page.getByTestId('mobile-nav-alerts').getByTestId('nav-unread-badge')).toBeVisible()
    await page.getByTestId('mobile-nav-alerts').click()
    await expect(page).toHaveURL(/\/notifications/)
    await expect(page.getByTestId('notifications-list')).toBeVisible()
    await expect(page.getByTestId('notification-row').first()).toBeVisible()

    await page.getByTestId('mobile-nav-dms').click()
    await expect(page).toHaveURL(/\/messages/)
    await expect(page.getByTestId('start-dm-form')).toBeVisible()
    await page.getByTestId('start-dm-username').fill('maya_chen')
    await page.getByTestId('start-dm-form').getByRole('button', { name: 'Message' }).click()
    await expect(page).toHaveURL(/\/messages\/\d+/)
    await expect(page.getByTestId('dm-header')).toContainText('maya_chen')
  })

  test('profile moderation + report stay usable at phone width', async ({ page }) => {
    const u = uniq()
    await apiSignup(page.request, u)
    await loginAs(page, u)

    await page.goto('/profile/maya_chen')
    await expect(page.getByTestId('moderation-controls')).toBeVisible()
    await expect(page.getByTestId('mute-button')).toBeVisible()
    await expect(page.getByTestId('block-button')).toBeVisible()
    await expect(page.getByTestId('message-button')).toBeVisible()

    await page.getByTestId('mobile-nav-feed').click()
    await page.getByTestId('feed-tab-for-you').click()
    const reportable = page.getByTestId('post-card').filter({ has: page.getByTestId('report-button') }).first()
    await expect(reportable).toBeVisible()
    await reportable.getByTestId('report-button').click()
    await expect(reportable.getByTestId('report-form')).toBeVisible()
  })
})
