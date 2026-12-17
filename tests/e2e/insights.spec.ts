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

test.describe('engagement insights dashboard', () => {
  test('logged-in user sees KPIs, pipeline health, funnel, and SQL traces', async ({ page }) => {
    await loginAs(page, 'anton_v')
    await page.goto('/insights')
    await expect(page.getByTestId('insights-page')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('insights-kpis')).toBeVisible()
    await expect(page.getByTestId('pipeline-health')).toBeVisible()
    await expect(page.getByTestId('pipeline-health')).toContainText(/Pipeline health/i)
    await expect(page.getByTestId('contract-rejects-24h')).toBeVisible()
    await expect(page.getByTestId('insights-funnel')).toBeVisible()
    await expect(page.getByTestId('insights-funnel')).toContainText(/signup/i)
    await expect(page.getByTestId('insights-dau')).toBeVisible()

    await page.getByTestId('insights-page').getByRole('button', { name: 'Under the Hood' }).click()
    await expect(page.getByTestId('hood-header-toggle')).toHaveAttribute('aria-pressed', 'true')
    await expect(
      page.getByText(/Activation funnel|DAU \/ WAU \/ MAU stickiness|Pipeline runs/i).first(),
    ).toBeVisible({
      timeout: 10_000,
    })
  })
})
