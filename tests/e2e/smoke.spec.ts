import { test, expect } from '@playwright/test'

test('home page responds and renders', async ({ page }) => {
  const res = await page.goto('/')
  expect(res?.status()).toBe(200)
  await expect(page.locator('body')).toBeVisible()
})

test('document has a lang attribute (a11y basic)', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('lang', /.+/) 
})
