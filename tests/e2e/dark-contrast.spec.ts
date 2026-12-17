import { test, expect, type Page, type Locator } from '@playwright/test'

/**
 * Dark / high-contrast readability: surfaces must not stay light while text
 * flips light (the white-card + light-text bug). Asserts relative luminance
 * contrast ≥ 4.5:1 on key text nodes inside themed surfaces.
 */

const PREFS_DARK =
  'theme=dark&text_size=default&density=comfortable&reduced_motion=0&high_contrast=0'
const PREFS_HC_DARK =
  'theme=dark&text_size=default&density=comfortable&reduced_motion=0&high_contrast=1'

async function setAppearance(page: Page, prefs: string) {
  await page.context().addCookies([
    {
      name: 'mm_prefs',
      value: encodeURIComponent(prefs),
      domain: '127.0.0.1',
      path: '/',
    },
  ])
}

function parseColor(raw: string): { r: number; g: number; b: number; a: number } | null {
  const s = raw.trim()
  if (!s || s === 'transparent' || s === 'rgba(0, 0, 0, 0)') return null
  const rgba = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(s)
  if (rgba) {
    return {
      r: Number(rgba[1]),
      g: Number(rgba[2]),
      b: Number(rgba[3]),
      a: rgba[4] == null ? 1 : Number(rgba[4]),
    }
  }
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s)
  if (hex) {
    let h = hex[1]
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2]
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
      a: 1,
    }
  }
  return null
}

function srgbChannel(c: number) {
  const x = c / 255
  return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)
}

function relativeLuminance(c: { r: number; g: number; b: number }) {
  return 0.2126 * srgbChannel(c.r) + 0.7152 * srgbChannel(c.g) + 0.0722 * srgbChannel(c.b)
}

function contrastRatio(fg: { r: number; g: number; b: number }, bg: { r: number; g: number; b: number }) {
  const L1 = relativeLuminance(fg)
  const L2 = relativeLuminance(bg)
  const lighter = Math.max(L1, L2)
  const darker = Math.min(L1, L2)
  return (lighter + 0.05) / (darker + 0.05)
}

async function solidBackground(page: Page, el: Locator): Promise<{ r: number; g: number; b: number }> {
  return el.evaluate((node) => {
    function parse(raw: string) {
      const m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(raw.trim())
      if (!m) return null
      return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] == null ? 1 : Number(m[4]) }
    }
    let cur: Element | null = node
    while (cur && cur !== document.documentElement) {
      const bg = parse(getComputedStyle(cur).backgroundColor)
      if (bg && bg.a >= 0.95) return { r: bg.r, g: bg.g, b: bg.b }
      cur = cur.parentElement
    }
    const root = parse(getComputedStyle(document.body).backgroundColor) || { r: 0, g: 0, b: 0, a: 1 }
    return { r: root.r, g: root.g, b: root.b }
  })
}

async function assertReadable(page: Page, locator: Locator, label: string, minRatio = 4.5) {
  await expect(locator, label + ' visible').toBeVisible()
  const colorRaw = await locator.evaluate((el) => getComputedStyle(el).color)
  const fg = parseColor(colorRaw)
  expect(fg, label + ' has parseable color: ' + colorRaw).not.toBeNull()
  if (!fg || fg.a < 0.5) return
  const bg = await solidBackground(page, locator)
  const ratio = contrastRatio(fg, bg)
  expect(ratio, `${label}: contrast ${ratio.toFixed(2)} (fg=${colorRaw} bg=rgb(${bg.r},${bg.g},${bg.b}))`).toBeGreaterThanOrEqual(
    minRatio,
  )
}

async function loginDemo(page: Page) {
  await page.goto('/login')
  const form = page.getByTestId('login-form')
  await form.locator('input[name=username]').fill('anton_v')
  await form.locator('input[name=password]').fill('password123')
  await form.getByRole('button', { name: 'Log in' }).click()
  await expect(page.getByTestId('login-jwt-state')).toHaveText('valid', { timeout: 15000 })
  // user_settings may override the cookie — force dark again after auth.
  await page.goto('/settings/appearance')
  await page.getByTestId('theme-dark').click()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await page.goto('/feed')
  await expect(page.getByTestId('logout')).toBeVisible({ timeout: 15000 })
}

test.describe('dark mode surface contrast', () => {
  test('dark theme: feed, profile, settings, insights stay readable', async ({ page }) => {
    await setAppearance(page, PREFS_DARK)
    await page.goto('/feed')
    await expect(page.locator('html')).toHaveClass(/dark/)

    // Guest feed surfaces
    await expect(page.getByTestId('feed-tabs')).toBeVisible()
    await assertReadable(page, page.getByRole('heading', { name: 'Home feed' }), 'feed title')
    await assertReadable(page, page.getByTestId('feed-tab-for-you'), 'for-you tab')

    // Cards once posts load
    const card = page.getByTestId('post-card').first()
    await expect(card).toBeVisible({ timeout: 15000 })
    await assertReadable(page, card.locator('a.font-semibold').first(), 'post author name')
    await assertReadable(page, card.locator('span.text-muted').first(), 'post handle', 3.0)

    const surfaceBg = await card.evaluate((el) => getComputedStyle(el).backgroundColor)
    const surface = parseColor(surfaceBg)
    expect(surface, 'post card surface').not.toBeNull()
    if (surface) {
      // Must be a dark surface (not near-white)
      expect(relativeLuminance(surface), 'post card luminance').toBeLessThan(0.35)
    }

    await loginDemo(page)

    await page.goto('/feed')
    await expect(page.getByTestId('composer')).toBeVisible()
    const composerBg = await page.getByTestId('composer').evaluate((el) => getComputedStyle(el).backgroundColor)
    const composer = parseColor(composerBg)
    expect(composer).not.toBeNull()
    if (composer) expect(relativeLuminance(composer), 'composer luminance').toBeLessThan(0.35)
    await assertReadable(page, page.getByTestId('composer').locator('textarea'), 'composer textarea', 3.0)

    // Expand ranking why if present (For you tab)
    await page.getByTestId('feed-tab-for-you').click()
    const whyToggle = page.getByTestId('rank-why-toggle').first()
    if (await whyToggle.count()) {
      await whyToggle.click()
      const breakdown = page.getByTestId('rank-why-panel').first()
      await expect(breakdown).toBeVisible()
      await assertReadable(page, breakdown.locator('.font-semibold').first(), 'rank breakdown score')
    }

    await page.goto('/profile/anton_v')
    await expect(page.getByTestId('profile-header').or(page.locator('h1')).first()).toBeVisible({ timeout: 15000 })
    await assertReadable(page, page.locator('h1').first(), 'profile heading')

    await page.goto('/settings/appearance')
    await expect(page.getByTestId('appearance-settings')).toBeVisible()
    await assertReadable(page, page.getByRole('heading', { name: 'Theme' }), 'settings theme heading')
    const settingsPanel = page.getByTestId('appearance-settings').locator('section').first()
    const settingsBg = await settingsPanel.evaluate((el) => getComputedStyle(el).backgroundColor)
    const settingsSurface = parseColor(settingsBg)
    expect(settingsSurface).not.toBeNull()
    if (settingsSurface) expect(relativeLuminance(settingsSurface), 'settings panel luminance').toBeLessThan(0.35)

    await page.goto('/insights')
    await expect(page.getByTestId('insights-page')).toBeVisible({ timeout: 15000 })
    await assertReadable(page, page.getByRole('heading', { name: 'Engagement insights' }), 'insights title')
    const insightsPanel = page.getByTestId('insights-page').locator('section').first()
    if (await insightsPanel.count()) {
      const ibg = await insightsPanel.evaluate((el) => getComputedStyle(el).backgroundColor)
      const isurf = parseColor(ibg)
      expect(isurf).not.toBeNull()
      if (isurf) expect(relativeLuminance(isurf), 'insights panel luminance').toBeLessThan(0.35)
    }

    await page.goto('/learn')
    await expect(page.getByTestId('learn-index')).toBeVisible()
    await assertReadable(page, page.getByRole('heading', { level: 1 }).first(), 'learn title')

    await page.goto('/tags/sqlite')
    await expect(page.locator('h1').first()).toBeVisible({ timeout: 15000 })
    await assertReadable(page, page.locator('h1').first(), 'tag title')

    await page.goto('/login')
    await assertReadable(page, page.getByRole('heading', { name: /Welcome back|Log in/i }).first(), 'login heading')

    await page.goto('/forgot-password')
    await assertReadable(page, page.getByRole('heading').first(), 'forgot-password heading')
  })

  test('high-contrast dark: surfaces stay dark and text readable', async ({ page }) => {
    await setAppearance(page, PREFS_HC_DARK)
    await page.goto('/feed')
    await expect(page.locator('html')).toHaveClass(/dark/)
    await expect(page.locator('html')).toHaveClass(/high-contrast/)

    const card = page.getByTestId('post-card').first()
    await expect(card).toBeVisible({ timeout: 15000 })
    const surfaceBg = await card.evaluate((el) => getComputedStyle(el).backgroundColor)
    const surface = parseColor(surfaceBg)
    expect(surface).not.toBeNull()
    if (surface) expect(relativeLuminance(surface), 'HC post card luminance').toBeLessThan(0.2)
    await assertReadable(page, card.locator('a.font-semibold').first(), 'HC author name')
  })
})
