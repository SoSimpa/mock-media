import { test, expect, type Page, type APIRequestContext } from '@playwright/test'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'

const DEMO_PASSWORD = 'password123'
const uniq = () => 'e2e_ms_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)

const PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

function writeTempPng(): string {
  const p = path.join(os.tmpdir(), 'mm-e2e-' + Date.now() + '.png')
  fs.writeFileSync(p, Buffer.from(PNG_B64, 'base64'))
  return p
}

/** Minimal MP4 with ftyp + mvhd (2.5s) for upload/play e2e. */
function writeTempMp4(): string {
  function box(type: string, payload: Buffer) {
    const header = Buffer.alloc(8)
    header.writeUInt32BE(8 + payload.length, 0)
    header.write(type, 4, 4, 'ascii')
    return Buffer.concat([header, payload])
  }
  const ftyp = box(
    'ftyp',
    Buffer.concat([Buffer.from('isom'), Buffer.from([0, 0, 0, 0]), Buffer.from('isomavc1')]),
  )
  const mvhdPayload = Buffer.alloc(108)
  mvhdPayload.writeUInt32BE(1000, 12)
  mvhdPayload.writeUInt32BE(2500, 16)
  mvhdPayload.writeUInt32BE(0x00010000, 20)
  mvhdPayload.writeUInt16BE(0x0100, 24)
  const data = Buffer.concat([ftyp, box('moov', box('mvhd', mvhdPayload))])
  const p = path.join(os.tmpdir(), 'mm-e2e-' + Date.now() + '.mp4')
  fs.writeFileSync(p, data)
  return p
}

async function uiLogin(page: Page, username: string, password = DEMO_PASSWORD) {
  await page.goto('/login')
  const form = page.getByTestId('login-form')
  await form.locator('input[name=username]').fill(username)
  await form.locator('input[name=password]').fill(password)
  await form.getByRole('button', { name: 'Log in' }).click()
}

async function apiSignup(request: APIRequestContext, username: string) {
  const r = await request.post('/api/auth/signup', {
    data: { username, email: username + '@example.com', display_name: 'E2E ' + username, password: DEMO_PASSWORD },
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

test.describe('video uploads', () => {
  test('composer can attach a video; player renders without autoplay sound', async ({ page }) => {
    const u = uniq()
    await apiSignup(page.request, u)
    await loginAs(page, u)
    const mp4Path = writeTempMp4()
    try {
      await page.goto('/compose')
      const composer = page.getByTestId('composer')
      await composer.locator('textarea').fill('video post ' + u)
      await composer.getByTestId('composer-image-input').setInputFiles(mp4Path)
      await expect(composer.getByTestId('composer-video-preview')).toBeVisible()
      await composer.getByRole('button', { name: 'Post' }).click()
      await expect(page).toHaveURL(/\/feed/)
      const card = page.getByTestId('post-card').filter({ hasText: 'video post ' + u })
      const video = card.getByTestId('post-video')
      await expect(video).toBeVisible()
      const src = await video.getAttribute('src')
      expect(src).toMatch(/^\/api\/media\/posts\//)
      // No autoplay: video should not be playing with sound on load.
      const autoplay = await video.evaluate((el: HTMLVideoElement) => ({
        autoplay: el.autoplay,
        paused: el.paused,
        muted: el.muted,
      }))
      expect(autoplay.autoplay).toBe(false)
      expect(autoplay.paused).toBe(true)
      const media = await page.request.get(src!)
      expect(media.status()).toBe(200)
      expect(media.headers()['content-type']).toMatch(/video\/mp4/)
    } finally {
      fs.rmSync(mp4Path, { force: true })
    }
  })
})

test.describe('image uploads', () => {
  test('composer can attach an image; media is served from /api/media', async ({ page }) => {
    const u = uniq()
    await apiSignup(page.request, u)
    await loginAs(page, u)
    const pngPath = writeTempPng()
    try {
      await page.goto('/compose')
      const composer = page.getByTestId('composer')
      await composer.locator('textarea').fill('upload post ' + u)
      await composer.getByTestId('composer-image-input').setInputFiles(pngPath)
      await expect(composer.getByTestId('composer-image-preview')).toBeVisible()
      await composer.getByRole('button', { name: 'Post' }).click()
      await expect(page).toHaveURL(/\/feed/)
      const card = page.getByTestId('post-card').filter({ hasText: 'upload post ' + u })
      await expect(card.getByTestId('post-media')).toBeVisible()
      const src = await card.getByTestId('post-media').getAttribute('src')
      expect(src).toMatch(/^\/api\/media\/posts\//)
      const media = await page.request.get(src!)
      expect(media.status()).toBe(200)
      expect(media.headers()['content-type']).toMatch(/image\/png/)
      expect(media.headers()['x-content-type-options']).toBe('nosniff')
    } finally {
      fs.rmSync(pngPath, { force: true })
    }
  })

  test('avatar upload sets avatar_url to /api/media and renders', async ({ page }) => {
    const u = uniq()
    await apiSignup(page.request, u)
    await loginAs(page, u)
    const pngPath = writeTempPng()
    try {
      await page.goto('/profile/' + u)
      await page.getByTestId('edit-profile-button').click()
      await page.getByTestId('avatar-file-input').setInputFiles(pngPath)
      await expect(page.getByTestId('edit-profile-form').locator('input[name=avatar_url]')).toHaveValue(
        /\/api\/media\/avatars\//,
      )
      await page.getByTestId('edit-profile-form').getByRole('button', { name: 'Save' }).click()
      await expect(page.getByTestId('profile-header').getByTestId('avatar-image')).toBeVisible()
      const src = await page.getByTestId('profile-header').getByTestId('avatar-image').getAttribute('src')
      expect(src).toMatch(/^\/api\/media\/avatars\//)
    } finally {
      fs.rmSync(pngPath, { force: true })
    }
  })

  test('path traversal on /api/media returns 404', async ({ page }) => {
    const r = await page.request.get('/api/media/posts/1/../../etc/passwd')
    expect(r.status()).toBe(404)
  })
})

test.describe('reposts, quotes, bookmarks', () => {
  test('repost and bookmark toggles; bookmarks page lists saved post', async ({ page }) => {
    const u = uniq()
    await apiSignup(page.request, u)
    await loginAs(page, u)

    const created = await page.request.post('/api/posts', { data: { body: 'social target ' + u } })
    expect(created.status()).toBe(201)
    const postId = (await created.json()).post.id as number

    await page.goto('/post/' + postId)
    const card = page.getByTestId('post-card')
    await card.getByTestId('repost-button').click()
    await expect(card.getByTestId('repost-button')).toHaveAttribute('aria-pressed', 'true')

    await card.getByTestId('bookmark-button').click()
    await expect(card.getByTestId('bookmark-button')).toHaveAttribute('aria-pressed', 'true')

    await page.goto('/bookmarks')
    await expect(page.getByTestId('post-card').filter({ hasText: 'social target ' + u })).toBeVisible()
  })

  test('quote compose creates a post with quoted block', async ({ page }) => {
    const u = uniq()
    await apiSignup(page.request, u)
    await loginAs(page, u)

    const created = await page.request.post('/api/posts', { data: { body: 'quote source ' + u } })
    expect(created.status()).toBe(201)
    const postId = (await created.json()).post.id as number

    await page.goto('/compose?quote=' + postId)
    await expect(page.getByTestId('quote-target')).toContainText('quote source ' + u)
    await page.getByTestId('composer').locator('textarea').fill('quoting you ' + u)
    await page.getByTestId('composer').getByRole('button', { name: 'Post' }).click()
    await expect(page).toHaveURL(/\/feed/)
    const quoteCard = page.getByTestId('post-card').filter({ hasText: 'quoting you ' + u })
    await expect(quoteCard.getByTestId('quoted-post')).toContainText('quote source ' + u)
  })
})
