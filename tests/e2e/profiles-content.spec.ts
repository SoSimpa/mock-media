import { test, expect, type Page, type APIRequestContext } from '@playwright/test'

const DEMO_PASSWORD = 'password123'
const uniq = () => 'e2e_pc_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)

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

test.describe('profile edit', () => {
  test('own profile can edit display name, bio, and avatar URL', async ({ page }) => {
    const u = uniq()
    await apiSignup(page.request, u)
    await loginAs(page, u)
    await page.goto('/profile/' + u)
    await expect(page.getByTestId('profile-header')).toContainText('@' + u)
    await page.getByTestId('edit-profile-button').click()
    const form = page.getByTestId('edit-profile-form')
    await form.locator('input[name=display_name]').fill('Edited ' + u)
    await form.locator('textarea[name=bio]').fill('Hello bio for ' + u)
    await form.locator('input[name=avatar_url]').fill('https://example.com/avatar-' + u + '.png')
    await form.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByTestId('profile-header')).toContainText('Edited ' + u)
    await expect(page.getByTestId('profile-header')).toContainText('Hello bio for ' + u)
    await expect(page.getByTestId('profile-header').getByTestId('avatar-image')).toBeVisible()
  })
})

test.describe('follower / following lists', () => {
  test('profile counts link to follower and following lists', async ({ page }) => {
    const u = uniq()
    await apiSignup(page.request, u)
    await loginAs(page, u)
    await page.request.put('/api/users/maya_chen/follow')
    await page.goto('/profile/' + u)
    await page.getByTestId('following-count-link').click()
    await expect(page).toHaveURL(new RegExp('/profile/' + u + '/following'))
    await expect(page.getByTestId('follow-list-title')).toHaveText('Following')
    await expect(page.getByTestId('follow-list')).toContainText('@maya_chen')

    await page.goto('/profile/maya_chen')
    await page.getByTestId('followers-count-link').click()
    await expect(page).toHaveURL(/\/profile\/maya_chen\/followers/)
    await expect(page.getByTestId('follow-list-title')).toHaveText('Followers')
    await expect(page.getByTestId('follow-list')).toContainText('@' + u)
  })
})

test.describe('edit / delete posts and comments', () => {
  test('author can edit a post and sees the edited label', async ({ page }) => {
    const u = uniq()
    await apiSignup(page.request, u)
    await loginAs(page, u)
    const created = await page.request.post('/api/posts', { data: { body: 'before edit ' + u } })
    expect(created.status()).toBe(201)
    const id = (await created.json()).post.id
    await page.goto('/post/' + id)
    await page.getByTestId('edit-post').click()
    const form = page.getByTestId('edit-post-form')
    await form.locator('textarea').fill('after edit ' + u + ' #edittag')
    await form.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByTestId('post-card')).toContainText('after edit ' + u)
    await expect(page.getByTestId('edited-label')).toBeVisible()
    await expect(page.getByTestId('hashtag-link')).toContainText('#edittag')
  })

  test('author can edit and delete a comment', async ({ page }) => {
    const u = uniq()
    await apiSignup(page.request, u)
    await loginAs(page, u)
    const created = await page.request.post('/api/posts', { data: { body: 'comment host ' + u } })
    const id = (await created.json()).post.id
    const c = await page.request.post('/api/posts/' + id + '/comments', { data: { body: 'c before ' + u } })
    expect(c.status()).toBe(201)
    await page.goto('/post/' + id)
    await page.getByTestId('edit-comment').click()
    const form = page.getByTestId('edit-comment-form')
    await form.locator('input').fill('c after @maya_chen ' + u)
    await form.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByTestId('comment')).toContainText('c after')
    await expect(page.getByTestId('edited-label')).toBeVisible()
    await expect(page.getByTestId('mention-link')).toContainText('@maya_chen')

    await page.getByTestId('delete-comment').click()
    await page.getByTestId('confirm-delete').click()
    await expect(page.getByTestId('comment')).toHaveCount(0)
  })
})

test.describe('mentions and hashtags as links', () => {
  test('rich text links navigate to profile and hashtag pages', async ({ page }) => {
    const u = uniq()
    await apiSignup(page.request, u)
    await loginAs(page, u)
    const created = await page.request.post('/api/posts', {
      data: { body: 'Ping @maya_chen about #sqlite ' + u },
    })
    const id = (await created.json()).post.id
    await page.goto('/post/' + id)
    await expect(page.getByTestId('mention-link')).toHaveAttribute('href', '/profile/maya_chen')
    await expect(page.getByTestId('hashtag-link')).toHaveAttribute('href', '/hashtag/sqlite')
    await page.getByTestId('hashtag-link').click()
    await expect(page).toHaveURL(/\/hashtag\/sqlite/)
    await expect(page.getByTestId('hashtag-title')).toHaveText('#sqlite')
    await expect(page.getByTestId('post-card').first()).toBeVisible()
  })
})

test.describe('profiles-content API traces', () => {
  test('PATCH profile/post/comment return real SQL traces', async ({ page }) => {
    const u = uniq()
    await apiSignup(page.request, u)
    await loginAs(page, u)

    const profile = await page.request.patch('/api/users/' + u, {
      data: { display_name: 'Trace ' + u, bio: 'b', avatar_url: null },
    })
    expect(profile.status()).toBe(200)
    const profileBody = await profile.json()
    expect(profileBody.trace?.[0]?.sql).toMatch(/UPDATE users SET display_name/)

    const created = await page.request.post('/api/posts', { data: { body: 'trace post ' + u } })
    const id = (await created.json()).post.id
    const edited = await page.request.patch('/api/posts/' + id, { data: { body: 'trace post edited ' + u } })
    expect(edited.status()).toBe(200)
    expect((await edited.json()).trace?.[0]?.sql).toMatch(/UPDATE posts SET body/)

    const c = await page.request.post('/api/posts/' + id + '/comments', { data: { body: 'trace c ' + u } })
    const cid = (await c.json()).comment.id
    const cEdit = await page.request.patch('/api/comments/' + cid, { data: { body: 'trace c edited ' + u } })
    expect(cEdit.status()).toBe(200)
    expect((await cEdit.json()).trace?.[0]?.sql).toMatch(/UPDATE comments SET body/)

    const followers = await page.request.get('/api/users/maya_chen/followers?trace=1')
    expect(followers.status()).toBe(200)
    expect((await followers.json()).trace?.[0]?.sql).toMatch(/FROM follows/)
  })
})
