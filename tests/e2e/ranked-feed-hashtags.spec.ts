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

test.describe('hashtag links + tag pages', () => {
  test('clicking a hashtag opens /tags/[tag]', async ({ page }) => {
    await loginAs(page, 'anton_v')
    await page.getByTestId('feed-tab-for-you').click()
    await expect(page.getByTestId('post-card').first()).toBeVisible()

    const tagLink = page.getByTestId('hashtag-link').first()
    await expect(tagLink).toBeVisible()
    const href = await tagLink.getAttribute('href')
    expect(href).toMatch(/^\/tags\//)
    await tagLink.click()
    await expect(page).toHaveURL(/\/tags\//)
    await expect(page.getByTestId('hashtag-title')).toBeVisible()
  })

  test('trending hashtags on feed link to tag pages', async ({ page }) => {
    await page.goto('/feed')
    await page.getByTestId('feed-tab-for-you').click()
    const trending = page.getByTestId('trending-hashtags')
    await expect(trending).toBeVisible()
    const link = trending.locator('a').first()
    await expect(link).toHaveAttribute('href', /\/tags\//)
    await link.click()
    await expect(page.getByTestId('hashtag-title')).toBeVisible()
  })
})

test.describe('ranked For You', () => {
  test('For You shows Why am I seeing this? after liking tagged posts', async ({ page }) => {
    await loginAs(page, 'anton_v')
    await page.getByTestId('feed-tab-for-you').click()
    await expect(page.getByTestId('post-card').first()).toBeVisible()

    // Like a few posts to bump affinity / engagement signals
    const likeButtons = page.getByTestId('like-button')
    const n = Math.min(3, await likeButtons.count())
    for (let i = 0; i < n; i++) {
      const btn = likeButtons.nth(i)
      if ((await btn.getAttribute('aria-pressed')) !== 'true') {
        await btn.click()
      }
    }

    await page.getByTestId('feed-tab-following').click()
    await page.getByTestId('feed-tab-for-you').click()
    await expect(page.getByTestId('rank-why').first()).toBeVisible()
    await page.getByTestId('rank-why-toggle').first().click()
    await expect(page.getByTestId('rank-why-panel').first()).toBeVisible()
    await expect(page.getByTestId('rank-why-panel').first()).toContainText(/Score|engagement/i)
  })

  test('Under the Hood shows ranking SQL on For You', async ({ page }) => {
    await loginAs(page, 'anton_v')
    await page.getByTestId('feed-tab-for-you').click()
    await expect(page.getByTestId('post-card').first()).toBeVisible()

    await page.getByTestId('hood-toggle').click()
    await expect(page.getByTestId('hood-drawer')).toBeVisible()
    await expect(page.getByTestId('hood-drawer')).toContainText(/For you|rank|score|LN|engagement/i)
  })
})
