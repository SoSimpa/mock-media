import { test, expect, type Page } from '@playwright/test'
import { spawnSync } from 'node:child_process'
import path from 'node:path'

const ROOT = path.resolve(__dirname, '../..')
const DEMO_PASSWORD = 'password123'

async function uiLogin(page: Page, username: string) {
  await page.goto('/login')
  const form = page.getByTestId('login-form')
  await form.locator('input[name=username]').fill(username)
  await form.locator('input[name=password]').fill(DEMO_PASSWORD)
  await form.getByRole('button', { name: 'Log in' }).click()
}

async function loginAs(page: Page, username: string) {
  await uiLogin(page, username)
  await expect(page.getByRole('button', { name: /Continue to feed/ })).toBeVisible()
  await page.goto('/feed')
  await expect(page.getByTestId('logout')).toBeVisible()
}

test.describe('view analytics pipeline', () => {
  test('view post emits event; author stats after ETL', async ({ page, request }) => {
    await loginAs(page, 'anton_v')

    // Compose a post we own so analytics panel is author-only guaranteed.
    await page.goto('/compose')
    const body = 'analytics e2e ' + Date.now()
    await page.getByTestId('composer').getByLabel('Post body').fill(body)
    await page.getByTestId('composer').getByRole('button', { name: /post/i }).click()
    await expect(page.getByTestId('post-card').filter({ hasText: body }).first()).toBeVisible({
      timeout: 15_000,
    })

    const card = page.getByTestId('post-card').filter({ hasText: body }).first()
    const postId = await card.getAttribute('data-post-id')
    expect(postId).toBeTruthy()

    await page.goto('/post/' + postId)
    await expect(page.getByTestId('view-tracker')).toBeVisible({ timeout: 10_000 })

    // ≥50% visible for 1s + dwell + batch flush window.
    await page.waitForTimeout(5500)
    await page.goto('/feed')

    const dbPath = process.env.E2E_DATABASE_PATH
    expect(dbPath, 'E2E_DATABASE_PATH from playwright.config').toBeTruthy()

    const etl = spawnSync('npx', ['tsx', 'scripts/etl-views.ts'], {
      cwd: ROOT,
      env: { ...process.env, DATABASE_PATH: dbPath },
      encoding: 'utf8',
    })
    expect(etl.status, etl.stdout + '\n' + etl.stderr).toBe(0)

    await page.goto('/post/' + postId)
    await expect(page.getByTestId('post-analytics-panel')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('post-analytics-lifetime')).toBeVisible()

    await page.goto('/analytics')
    await expect(page.getByTestId('author-analytics-dashboard')).toBeVisible()
    await expect(page.getByTestId('top-by-views')).toBeVisible()

    // Non-author forbidden.
    await loginAs(page, 'maya_chen')
    const cookie = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join('; ')
    const res = await request.get('/api/posts/' + postId + '/analytics', {
      headers: { cookie },
    })
    expect(res.status()).toBe(403)
  })
})
