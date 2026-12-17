import { test, expect } from '@playwright/test'

test.describe('teaching pages and polish chrome', () => {
  test('schema explorer lists tables and a relationship diagram', async ({ page }) => {
    await page.goto('/schema')
    await expect(page.getByTestId('schema-explorer')).toBeVisible()
    await expect(page.getByTestId('schema-diagram')).toBeVisible()
    await expect(page.getByTestId('schema-table-users')).toBeVisible()
    await expect(page.getByTestId('schema-table-posts')).toBeVisible()
    await page.getByTestId('schema-filter').fill('follow')
    await expect(page.getByTestId('schema-table-follows')).toBeVisible()
    await expect(page.getByTestId('schema-table-users')).toHaveCount(0)
  })

  test('guided lessons index and a lesson page link into the live app', async ({ page }) => {
    await page.goto('/learn')
    await expect(page.getByTestId('learn-index')).toBeVisible()
    await page.getByTestId('learn-card-hashing').click()
    await expect(page).toHaveURL(/\/learn\/hashing$/)
    await expect(page.getByTestId('lesson-hashing')).toBeVisible()
    await expect(page.getByRole('link', { name: /Sign up and watch the hash/i })).toHaveAttribute('href', '/signup')
  })

  test('unknown route shows not-found UI', async ({ page }) => {
    const res = await page.goto('/this-route-does-not-exist-mm')
    expect(res?.status()).toBe(404)
    await expect(page.getByTestId('not-found')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Home feed' })).toBeVisible()
  })

  test('dark mode toggle flips the html.dark class', async ({ page }) => {
    await page.goto('/feed')
    await page.context().addCookies([
      {
        name: 'mm_prefs',
        value: encodeURIComponent('theme=light&text_size=default&density=comfortable&reduced_motion=0&high_contrast=0'),
        domain: '127.0.0.1',
        path: '/',
      },
    ])
    await page.reload()
    await expect(page.locator('html')).not.toHaveClass(/dark/)
    await page.getByTestId('theme-toggle').click()
    await expect(page.locator('html')).toHaveClass(/dark/)
    await expect
      .poll(async () => {
        const cookies = await page.context().cookies()
        const prefs = cookies.find((c) => c.name === 'mm_prefs')
        return prefs ? decodeURIComponent(prefs.value) : ''
      })
      .toContain('theme=dark')
  })

  test('keyboard shortcut help opens from the header button', async ({ page }) => {
    await page.goto('/feed')
    await page.getByTestId('shortcuts-toggle').click()
    await expect(page.getByTestId('shortcuts-help')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('shortcuts-help')).toHaveCount(0)
  })

  test('favicon / icon route responds', async ({ page }) => {
    const res = await page.goto('/icon')
    expect(res?.ok()).toBeTruthy()
    const ct = res?.headers()['content-type'] ?? ''
    expect(ct).toMatch(/image\/(png|x-icon|svg\+xml)/)
  })
})
