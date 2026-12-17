import { test, expect, type Page } from '@playwright/test'

const DEMO_PASSWORD = 'password123'

async function loginAs(page: Page, username: string) {
  await page.goto('/login')
  const form = page.getByTestId('login-form')
  await form.locator('input[name=username]').fill(username)
  await form.locator('input[name=password]').fill(DEMO_PASSWORD)
  await form.getByRole('button', { name: 'Log in' }).click()
  await expect(page.getByRole('button', { name: /Continue to feed/ })).toBeVisible()
  await page.goto('/feed')
  await expect(page.getByTestId('logout')).toBeVisible()
}

test.describe('feed tabs + load-more', () => {
  test('Following / For you tabs switch and show posts', async ({ page }) => {
    await loginAs(page, 'anton_v')
    await expect(page.getByTestId('feed-tabs')).toBeVisible()
    await expect(page.getByTestId('feed-tab-following')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('post-card').first()).toBeVisible()

    await page.getByTestId('feed-tab-for-you').click()
    await expect(page.getByTestId('feed-tab-for-you')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('post-card').first()).toBeVisible()
  })

  test('load-more appends posts via next_cursor', async ({ page }) => {
    await page.goto('/feed')
    await page.getByTestId('feed-tab-for-you').click()
    await expect(page.getByTestId('post-card').first()).toBeVisible()
    const initial = await page.getByTestId('post-card').count()
    const loadMore = page.getByTestId('feed-load-more')
    if (await loadMore.count()) {
      await loadMore.click()
      await expect.poll(async () => page.getByTestId('post-card').count()).toBeGreaterThan(initial)
    } else {
      await expect(page.getByTestId('feed-end')).toBeVisible()
    }
  })
})

test.describe('search FTS5', () => {
  test('search finds users/posts/hashtags and shows FTS query', async ({ page }) => {
    await page.goto('/search')
    await expect(page.getByTestId('search-form')).toBeVisible()
    await page.getByTestId('search-input').fill('sqlite')
    await page.getByTestId('search-submit').click()
    await expect(page.getByTestId('fts-query')).toContainText('sqlite*')
    await expect(page.getByTestId('search-hashtags')).toContainText('#sqlite')
    await expect(page.getByTestId('search-posts').getByTestId('post-card').first()).toBeVisible()
  })

  test('empty search shows trending hashtags', async ({ page }) => {
    await page.goto('/search')
    await expect(page.getByTestId('search-trending')).toBeVisible()
    await expect(page.getByTestId('search-trending')).toContainText('#')
  })
})

test.describe('notifications', () => {
  test('badge, inbox, and mark-all-read', async ({ page }) => {
    await loginAs(page, 'anton_v')
    // Seed data gives anton unread notifications.
    await expect(page.getByTestId('nav-unread-badge').first()).toBeVisible()
    await page.goto('/notifications')
    await expect(page.getByTestId('notifications-list')).toBeVisible()
    await expect(page.getByTestId('notification-row').first()).toBeVisible()

    await page.getByTestId('mark-all-read').click()
    await expect.poll(async () => page.getByTestId('nav-unread-badge').count()).toBe(0)
    await expect(page.getByTestId('mark-all-read')).toBeDisabled()
  })

  test('logged-out notifications prompts login', async ({ page }) => {
    await page.goto('/notifications')
    await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible()
    await expect(page.getByRole('main').getByRole('link', { name: 'Log in' })).toBeVisible()
  })
})
