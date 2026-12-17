// REST client for the API routes documented in db/API.md (Database Manager owns app/api/*).
// Auth: the JWT lives in the httpOnly cookie "ms_token", set/cleared by the API.
// The browser sends it automatically on same-origin fetch; client JS never reads,
// stores, or decodes it. The current user comes only from GET /api/auth/me,
// which the server answers after verifying the cookie.

import {
  ApiError,
  type CommentView,
  type ConversationView,
  type FeedTab,
  type HashtagView,
  type MessageView,
  type NotificationView,
  type PostView,
  type ProfileView,
  type PublicUser,
  type QueryTrace,
  type SuggestedUser,
  type Traced,
} from './ui-types'

export const DEMO_PASSWORD = 'password123'

export interface HashTrace {
  algorithm?: string
  version?: string
  cost?: number
  salt?: string
  digest?: string
  hash?: string
  stored_in?: string
  [k: string]: unknown
}

export interface SignupResponse {
  user: PublicUser
  under_the_hood?: HashTrace
}

export interface LoginResponse {
  user: PublicUser
  under_the_hood?: {
    password_check?: { algorithm?: string; cost?: number; stored_hash?: string; match?: boolean }
    jwt?: { header?: Record<string, unknown>; payload?: Record<string, unknown> }
  }
}

export type TokenState = 'logged_out' | 'valid' | 'expired' | 'invalid'

/** GET /api/auth/inspect — server reads the httpOnly cookie and returns decoded parts. */
export interface JwtInspect {
  token_state: TokenState
  header: Record<string, unknown> | null
  payload: Record<string, unknown> | null
  signature: string | null
  expires_at: string | null
}

type Json = Record<string, unknown>

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch('/api' + path, {
      ...init,
      credentials: 'same-origin',
      headers: { ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(init.headers ?? {}) },
      cache: 'no-store',
    })
  } catch {
    throw new ApiError('Network error talking to the API.', 0)
  }
  const text = await res.text()
  let body: unknown = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = null
  }
  if (!res.ok) {
    const err = (body as { error?: { message?: string; code?: string } } | null)?.error
    const msg =
      err?.message ??
      (res.status === 404 && body == null ? 'API route ' + path.split('?')[0] + ' is not available (404).' : 'Request failed (' + res.status + ').')
    throw new ApiError(msg, res.status, err?.code)
  }
  return body as T
}

/** API.md says trace is an array of QueryTrace; lib/db.ts helpers return a single object. Accept both. */
export function normalizeTrace(t: unknown): QueryTrace[] {
  if (!t) return []
  const list = Array.isArray(t) ? t : [t]
  return list
    .filter((x): x is Json => !!x && typeof x === 'object')
    .map((x) => ({
      label: typeof x.label === 'string' ? x.label : 'Query',
      sql: typeof x.sql === 'string' ? x.sql : '',
      params: x.params && typeof x.params === 'object' ? (x.params as Record<string, unknown>) : undefined,
      columns: Array.isArray(x.columns) ? (x.columns as string[]) : [],
      rows: Array.isArray(x.rows) ? (x.rows as Record<string, unknown>[]) : [],
      note: typeof x.note === 'string' ? x.note : undefined,
    }))
}

const enc = encodeURIComponent

export const api = {
  mode: 'rest' as const,

  signup(input: { username: string; email: string; display_name: string; password: string }) {
    return request<SignupResponse>('/auth/signup', { method: 'POST', body: JSON.stringify(input) })
  },

  login(input: { username: string; password: string }) {
    return request<LoginResponse>('/auth/login', { method: 'POST', body: JSON.stringify(input) })
  },

  logout() {
    return request<{ ok: boolean }>('/auth/logout', { method: 'POST' })
  },

  changeUsername(input: { username: string; password: string }) {
    return request<{ user: PublicUser; trace?: QueryTrace[]; under_the_hood?: unknown }>(
      '/settings/account/username',
      { method: 'POST', body: JSON.stringify(input) },
    )
  },

  changePassword(input: { current_password: string; new_password: string }) {
    return request<{ ok: boolean; token_version: number; trace?: QueryTrace[]; under_the_hood?: unknown }>(
      '/settings/account/password',
      { method: 'POST', body: JSON.stringify(input) },
    )
  },

  forgotPassword(input: { email?: string; username?: string }) {
    return request<{ ok: boolean; message: string; trace?: QueryTrace[] }>('/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify(input),
    })
  },

  forgotUsername(input: { email: string }) {
    return request<{ ok: boolean; message: string; trace?: QueryTrace[] }>('/auth/forgot-username', {
      method: 'POST',
      body: JSON.stringify(input),
    })
  },

  resetPassword(input: { token: string; new_password: string }) {
    return request<{
      ok: boolean
      user: PublicUser
      trace?: QueryTrace[]
      under_the_hood?: unknown
    }>('/auth/reset-password', { method: 'POST', body: JSON.stringify(input) })
  },

  async getAppearance() {
    return request<{
      prefs: {
        theme: string
        text_size: string
        reduced_motion: boolean
        high_contrast: boolean
        density: string
      }
      source: string
      trace?: QueryTrace[]
    }>('/settings/appearance')
  },

  putAppearance(prefs: {
    theme: string
    text_size: string
    reduced_motion: boolean
    high_contrast: boolean
    density: string
  }) {
    return request<{ prefs: typeof prefs; source: string; trace?: QueryTrace[] }>('/settings/appearance', {
      method: 'PUT',
      body: JSON.stringify(prefs),
    })
  },

  async devOutbox(limit = 50) {
    const r = await request<{
      messages: Array<{
        id: number
        kind: string
        to_email: string
        subject: string
        body: string
        meta_json: string | null
        created_at: string
      }>
      trace?: unknown
    }>('/dev/outbox?limit=' + limit + '&trace=1')
    return { messages: r.messages ?? [], trace: normalizeTrace(r.trace) }
  },

  async me(): Promise<PublicUser | null> {
    try {
      const r = await request<{ user: PublicUser | null }>('/auth/me')
      return r.user ?? null
    } catch {
      return null
    }
  },

  async inspectJwt(): Promise<JwtInspect> {
    try {
      const r = await request<Partial<JwtInspect>>('/auth/inspect')
      return {
        token_state: (r.token_state as TokenState) ?? 'logged_out',
        header: r.header ?? null,
        payload: r.payload ?? null,
        signature: r.signature ?? null,
        expires_at: r.expires_at ?? null,
      }
    } catch {
      return { token_state: 'logged_out', header: null, payload: null, signature: null, expires_at: null }
    }
  },

  async getFeed(opts: { limit?: number; cursor?: string | null; tab?: FeedTab } = {}): Promise<
    Traced<PostView[]> & { next_cursor: string | null; tab: FeedTab }
  > {
    const params = new URLSearchParams()
    params.set('limit', String(opts.limit ?? 10))
    params.set('trace', '1')
    if (opts.tab) params.set('tab', opts.tab)
    if (opts.cursor) params.set('cursor', opts.cursor)
    const r = await request<{ posts: PostView[]; next_cursor: string | null; tab?: FeedTab; trace?: unknown }>(
      '/feed?' + params.toString(),
    )
    return {
      data: r.posts ?? [],
      next_cursor: r.next_cursor ?? null,
      tab: r.tab === 'for_you' ? 'for_you' : 'following',
      trace: normalizeTrace(r.trace),
    }
  },

  async search(q: string, type: 'all' | 'users' | 'posts' | 'hashtags' = 'all'): Promise<
    Traced<{ users: SuggestedUser[]; posts: PostView[]; hashtags: HashtagView[] }> & {
      q: string
      fts_query: string | null
    }
  > {
    const params = new URLSearchParams({ q, type, limit: '20', trace: '1' })
    const r = await request<{
      q: string
      fts_query: string | null
      users: SuggestedUser[]
      posts: PostView[]
      hashtags: HashtagView[]
      trace?: unknown
    }>('/search?' + params.toString())
    return {
      data: { users: r.users ?? [], posts: r.posts ?? [], hashtags: r.hashtags ?? [] },
      q: r.q ?? q,
      fts_query: r.fts_query ?? null,
      trace: normalizeTrace(r.trace),
    }
  },

  async trendingHashtags(limit = 10): Promise<Traced<HashtagView[]>> {
    const r = await request<{ hashtags: HashtagView[]; trace?: unknown }>(
      '/hashtags/trending?limit=' + limit + '&trace=1',
    )
    return { data: r.hashtags ?? [], trace: normalizeTrace(r.trace) }
  },

  async getNotifications(opts: { limit?: number; cursor?: string | null } = {}): Promise<
    Traced<NotificationView[]> & { next_cursor: string | null; unread_count: number }
  > {
    const params = new URLSearchParams()
    params.set('limit', String(opts.limit ?? 20))
    params.set('trace', '1')
    if (opts.cursor) params.set('cursor', opts.cursor)
    const r = await request<{
      notifications: NotificationView[]
      next_cursor: string | null
      unread_count: number
      trace?: unknown
    }>('/notifications?' + params.toString())
    return {
      data: r.notifications ?? [],
      next_cursor: r.next_cursor ?? null,
      unread_count: r.unread_count ?? 0,
      trace: normalizeTrace(r.trace),
    }
  },

  async unreadNotificationCount(): Promise<{ unread_count: number; trace: QueryTrace[] }> {
    const r = await request<{ unread_count: number; trace?: unknown }>('/notifications/unread-count?trace=1')
    return { unread_count: r.unread_count ?? 0, trace: normalizeTrace(r.trace) }
  },

  async markNotificationsRead(ids?: number[]): Promise<{ marked: number; unread_count: number; trace: QueryTrace[] }> {
    const r = await request<{ marked: number; unread_count: number; trace?: unknown }>('/notifications/read', {
      method: 'POST',
      body: JSON.stringify(ids ? { ids } : {}),
    })
    return { marked: r.marked ?? 0, unread_count: r.unread_count ?? 0, trace: normalizeTrace(r.trace) }
  },

  async listUsers(): Promise<Traced<SuggestedUser[]>> {
    const r = await request<{ users: SuggestedUser[]; trace?: unknown }>('/users?trace=1')
    return { data: r.users ?? [], trace: normalizeTrace(r.trace) }
  },

  async getProfile(username: string): Promise<Traced<ProfileView>> {
    const r = await request<{ profile: ProfileView; trace?: unknown }>('/users/' + enc(username) + '?trace=1')
    return { data: r.profile, trace: normalizeTrace(r.trace) }
  },

  async updateProfile(
    username: string,
    input: { display_name: string; bio: string | null; avatar_url: string | null },
  ): Promise<{ profile: ProfileView; trace: QueryTrace[] }> {
    const r = await request<{ profile: ProfileView; trace?: unknown }>('/users/' + enc(username), {
      method: 'PATCH',
      body: JSON.stringify(input),
    })
    return { profile: r.profile, trace: normalizeTrace(r.trace) }
  },

  async getUserPosts(username: string): Promise<Traced<PostView[]>> {
    const r = await request<{ posts: PostView[]; trace?: unknown }>('/users/' + enc(username) + '/posts?trace=1')
    return { data: r.posts ?? [], trace: normalizeTrace(r.trace) }
  },

  async getFollowers(username: string): Promise<Traced<SuggestedUser[]>> {
    const r = await request<{ users: SuggestedUser[]; trace?: unknown }>(
      '/users/' + enc(username) + '/followers?trace=1',
    )
    return { data: r.users ?? [], trace: normalizeTrace(r.trace) }
  },

  async getFollowing(username: string): Promise<Traced<SuggestedUser[]>> {
    const r = await request<{ users: SuggestedUser[]; trace?: unknown }>(
      '/users/' + enc(username) + '/following?trace=1',
    )
    return { data: r.users ?? [], trace: normalizeTrace(r.trace) }
  },

  async getHashtagPosts(
    tag: string,
    opts: { limit?: number; cursor?: string | null } = {},
  ): Promise<Traced<PostView[]> & { tag: string; next_cursor: string | null }> {
    const params = new URLSearchParams()
    params.set('limit', String(opts.limit ?? 20))
    params.set('trace', '1')
    if (opts.cursor) params.set('cursor', opts.cursor)
    const r = await request<{ tag: string; posts: PostView[]; next_cursor: string | null; trace?: unknown }>(
      '/hashtags/' + enc(tag) + '/posts?' + params.toString(),
    )
    return {
      data: r.posts ?? [],
      tag: r.tag ?? tag,
      next_cursor: r.next_cursor ?? null,
      trace: normalizeTrace(r.trace),
    }
  },

  async getPost(postId: number): Promise<Traced<PostView>> {
    const r = await request<{ post: PostView; trace?: unknown }>('/posts/' + postId + '?trace=1')
    return { data: r.post, trace: normalizeTrace(r.trace) }
  },

  async getComments(postId: number): Promise<Traced<CommentView[]>> {
    const r = await request<{ comments: CommentView[]; trace?: unknown }>('/posts/' + postId + '/comments?trace=1')
    return { data: r.comments ?? [], trace: normalizeTrace(r.trace) }
  },

  async createPost(
    body: string,
    opts: {
      media_path?: string | null
      media_mime?: string | null
      quote_of_post_id?: number | null
      media?: Array<{
        kind: 'image' | 'video'
        path: string
        mime: string
        position?: number
        bytes?: number | null
        duration_ms?: number | null
        poster_path?: string | null
      }> | null
    } = {},
  ): Promise<PostView> {
    const r = await request<{ post: PostView }>('/posts', {
      method: 'POST',
      body: JSON.stringify({
        body,
        media_path: opts.media_path ?? null,
        media_mime: opts.media_mime ?? null,
        quote_of_post_id: opts.quote_of_post_id ?? null,
        media: opts.media ?? null,
      }),
    })
    return r.post
  },

  async uploadImage(file: File, purpose: 'post' | 'avatar' = 'post', poster?: File | null): Promise<{
    media_path: string
    media_mime: string
    url: string
    bytes: number
    kind: 'image' | 'video'
    duration_ms: number | null
    poster_path: string | null
    poster_url: string | null
    trace: QueryTrace[]
  }> {
    const form = new FormData()
    form.append('file', file)
    form.append('purpose', purpose)
    if (poster) form.append('poster', poster)
    let res: Response
    try {
      res = await fetch('/api/uploads', { method: 'POST', body: form, credentials: 'same-origin', cache: 'no-store' })
    } catch {
      throw new ApiError('Network error talking to the API.', 0)
    }
    const text = await res.text()
    let body: unknown = null
    try {
      body = text ? JSON.parse(text) : null
    } catch {
      body = null
    }
    if (!res.ok) {
      const err = (body as { error?: { message?: string; code?: string } } | null)?.error
      throw new ApiError(err?.message ?? 'Upload failed (' + res.status + ').', res.status, err?.code)
    }
    const r = body as {
      media_path: string
      media_mime: string
      url: string
      bytes: number
      kind?: 'image' | 'video'
      duration_ms?: number | null
      poster_path?: string | null
      poster_url?: string | null
      trace?: unknown
    }
    return {
      media_path: r.media_path,
      media_mime: r.media_mime,
      url: r.url,
      bytes: r.bytes,
      kind: r.kind ?? (r.media_mime.startsWith('video/') ? 'video' : 'image'),
      duration_ms: r.duration_ms ?? null,
      poster_path: r.poster_path ?? null,
      poster_url: r.poster_url ?? null,
      trace: normalizeTrace(r.trace),
    }
  },

  async getBookmarks(opts: { limit?: number; cursor?: string | null } = {}): Promise<
    Traced<PostView[]> & { next_cursor: string | null }
  > {
    const params = new URLSearchParams()
    params.set('limit', String(opts.limit ?? 20))
    params.set('trace', '1')
    if (opts.cursor) params.set('cursor', opts.cursor)
    const r = await request<{ posts: PostView[]; next_cursor: string | null; trace?: unknown }>(
      '/bookmarks?' + params.toString(),
    )
    return { data: r.posts ?? [], next_cursor: r.next_cursor ?? null, trace: normalizeTrace(r.trace) }
  },

  async setRepost(postId: number, reposted: boolean) {
    const r = await request<{
      post_id: number
      reposted_by_me: boolean
      repost_count: number
      trace?: unknown
    }>('/posts/' + postId + '/repost', { method: reposted ? 'PUT' : 'DELETE' })
    return {
      post_id: r.post_id,
      reposted_by_me: r.reposted_by_me,
      repost_count: r.repost_count,
      trace: normalizeTrace(r.trace),
    }
  },

  async setBookmark(postId: number, bookmarked: boolean) {
    const r = await request<{ post_id: number; bookmarked_by_me: boolean; trace?: unknown }>(
      '/posts/' + postId + '/bookmark',
      { method: bookmarked ? 'PUT' : 'DELETE' },
    )
    return {
      post_id: r.post_id,
      bookmarked_by_me: r.bookmarked_by_me,
      trace: normalizeTrace(r.trace),
    }
  },

  /** PATCH /api/posts/:id (author only). Sets edited_at. */
  async updatePost(postId: number, body: string): Promise<{ post: PostView; trace: QueryTrace[] }> {
    const r = await request<{ post: PostView; trace?: unknown }>('/posts/' + postId, {
      method: 'PATCH',
      body: JSON.stringify({ body }),
    })
    return { post: r.post, trace: normalizeTrace(r.trace) }
  },

  /** POST /api/posts/:id/comments. parent_comment_id null = top-level comment; otherwise a reply on the same post. */
  async addComment(
    postId: number,
    body: string,
    parentCommentId: number | null = null,
  ): Promise<{ comment: CommentView; trace: QueryTrace[] }> {
    const r = await request<{ comment: CommentView; trace?: unknown }>('/posts/' + postId + '/comments', {
      method: 'POST',
      body: JSON.stringify({ body, parent_comment_id: parentCommentId }),
    })
    return { comment: r.comment, trace: normalizeTrace(r.trace) }
  },

  /** PATCH /api/comments/:id (author only). Sets edited_at. */
  async updateComment(commentId: number, body: string): Promise<{ comment: CommentView; trace: QueryTrace[] }> {
    const r = await request<{ comment: CommentView; trace?: unknown }>('/comments/' + commentId, {
      method: 'PATCH',
      body: JSON.stringify({ body }),
    })
    return { comment: r.comment, trace: normalizeTrace(r.trace) }
  },

  /** DELETE /api/comments/:id (author only). Nested replies cascade. */
  async deleteComment(commentId: number): Promise<{ ok: boolean; post_id: number; trace: QueryTrace[] }> {
    const r = await request<{ ok: boolean; post_id: number; trace?: unknown }>('/comments/' + commentId, {
      method: 'DELETE',
    })
    return { ok: r.ok, post_id: r.post_id, trace: normalizeTrace(r.trace) }
  },

  /** DELETE /api/posts/:id (author only). Includes real CASCADE traces from the server. */
  async deletePost(postId: number) {
    const r = await request<{ ok: boolean; trace?: unknown }>('/posts/' + postId, { method: 'DELETE' })
    return { ok: r.ok, trace: normalizeTrace(r.trace) }
  },

  async setLike(postId: number, liked: boolean) {
    const r = await request<{ post_id: number; liked_by_me: boolean; like_count: number; trace?: unknown }>(
      '/posts/' + postId + '/like',
      { method: liked ? 'PUT' : 'DELETE' },
    )
    return { post_id: r.post_id, liked_by_me: r.liked_by_me, like_count: r.like_count, trace: normalizeTrace(r.trace) }
  },

  async setFollow(username: string, following: boolean) {
    const r = await request<{ username: string; is_following: boolean; follower_count: number; trace?: unknown }>(
      '/users/' + enc(username) + '/follow',
      { method: following ? 'PUT' : 'DELETE' },
    )
    return {
      username: r.username,
      is_following: r.is_following,
      follower_count: r.follower_count,
      trace: normalizeTrace(r.trace),
    }
  },

  async setBlock(username: string, blocked: boolean) {
    const r = await request<{ username: string; is_blocked_by_me: boolean; trace?: unknown }>(
      '/users/' + enc(username) + '/block',
      { method: blocked ? 'PUT' : 'DELETE' },
    )
    return {
      username: r.username,
      is_blocked_by_me: r.is_blocked_by_me,
      trace: normalizeTrace(r.trace),
    }
  },

  async setMute(username: string, muted: boolean) {
    const r = await request<{ username: string; is_muted_by_me: boolean; trace?: unknown }>(
      '/users/' + enc(username) + '/mute',
      { method: muted ? 'PUT' : 'DELETE' },
    )
    return {
      username: r.username,
      is_muted_by_me: r.is_muted_by_me,
      trace: normalizeTrace(r.trace),
    }
  },

  async reportPost(postId: number, reason: string) {
    const r = await request<{ report: { id: number; post_id: number | null; reason: string }; trace?: unknown }>(
      '/posts/' + postId + '/report',
      { method: 'POST', body: JSON.stringify({ reason }) },
    )
    return { report: r.report, trace: normalizeTrace(r.trace) }
  },

  async getConversations(): Promise<Traced<ConversationView[]>> {
    const r = await request<{ conversations: ConversationView[]; trace?: unknown }>('/conversations?trace=1')
    return { data: r.conversations ?? [], trace: normalizeTrace(r.trace) }
  },

  async openConversation(username: string): Promise<{
    conversation: ConversationView
    created: boolean
    trace: QueryTrace[]
  }> {
    const r = await request<{ conversation: ConversationView; created: boolean; trace?: unknown }>(
      '/conversations',
      { method: 'POST', body: JSON.stringify({ username }) },
    )
    return { conversation: r.conversation, created: r.created, trace: normalizeTrace(r.trace) }
  },

  async getMessages(
    conversationId: number,
    opts: { limit?: number; cursor?: string | null; mark_read?: boolean } = {},
  ): Promise<Traced<MessageView[]> & { next_cursor: string | null; marked_read: number }> {
    const params = new URLSearchParams()
    params.set('limit', String(opts.limit ?? 50))
    params.set('trace', '1')
    if (opts.cursor) params.set('cursor', opts.cursor)
    if (opts.mark_read === false) params.set('mark_read', '0')
    const r = await request<{
      messages: MessageView[]
      next_cursor: string | null
      marked_read: number
      trace?: unknown
    }>('/conversations/' + conversationId + '/messages?' + params.toString())
    return {
      data: r.messages ?? [],
      next_cursor: r.next_cursor ?? null,
      marked_read: r.marked_read ?? 0,
      trace: normalizeTrace(r.trace),
    }
  },

  async sendMessage(conversationId: number, body: string): Promise<{ message: MessageView; trace: QueryTrace[] }> {
    const r = await request<{ message: MessageView; trace?: unknown }>(
      '/conversations/' + conversationId + '/messages',
      { method: 'POST', body: JSON.stringify({ body }) },
    )
    return { message: r.message, trace: normalizeTrace(r.trace) }
  },

  /**
   * GET /api/debug/users-table.
   * Production: 404. Local: own row when logged in, full table with DEBUG_ENDPOINTS=1,
   * or a gated note when neither applies.
   */
  async inspectUsersTable(): Promise<QueryTrace | null> {
    try {
      const r = await request<unknown>('/debug/users-table')
      return normalizeTrace(r)[0] ?? null
    } catch {
      return null
    }
  },

  /** POST /api/analytics/events — batch view ingest (contract schema_version=1). */
  async postViewEvents(events: Array<{
    event_id: string
    post_id: number
    session_id: string
    surface: 'feed' | 'profile' | 'post'
    started_at: string
    dwell_ms: number
  }>): Promise<{
    ok: boolean
    accepted: number
    duplicates: number
    rejected_missing_post: number
    rejected_contract: number
    schema_version: number
    batch_id?: string
    trace: QueryTrace[]
  }> {
    const r = await request<{
      ok: boolean
      accepted: number
      duplicates: number
      rejected_missing_post: number
      rejected_contract?: number
      schema_version?: number
      batch_id?: string
      trace?: unknown
    }>('/analytics/events?trace=1', {
      method: 'POST',
      body: JSON.stringify({ schema_version: 1, events }),
    })
    return {
      ok: r.ok,
      accepted: r.accepted,
      duplicates: r.duplicates,
      rejected_missing_post: r.rejected_missing_post,
      rejected_contract: r.rejected_contract ?? 0,
      schema_version: r.schema_version ?? 1,
      batch_id: r.batch_id,
      trace: normalizeTrace(r.trace),
    }
  },

  /** GET /api/posts/:id/analytics — author only. */
  async getPostAnalytics(postId: number): Promise<{
    lifetime: {
      post_id: number
      views: number
      unique_viewers: number
      total_dwell_ms: number
      avg_dwell_ms: number
      p50_dwell_ms: number | null
      p90_dwell_ms: number | null
      updated_at: string
    }
    days: Array<{
      post_id: number
      day: string
      views: number
      unique_viewers: number
      total_dwell_ms: number
      avg_dwell_ms: number
      p50_dwell_ms: number | null
      p90_dwell_ms: number | null
      updated_at: string
    }>
    trace: QueryTrace[]
  }> {
    const r = await request<{
      lifetime: {
        post_id: number
        views: number
        unique_viewers: number
        total_dwell_ms: number
        avg_dwell_ms: number
        p50_dwell_ms: number | null
        p90_dwell_ms: number | null
        updated_at: string
      }
      days: Array<{
        post_id: number
        day: string
        views: number
        unique_viewers: number
        total_dwell_ms: number
        avg_dwell_ms: number
        p50_dwell_ms: number | null
        p90_dwell_ms: number | null
        updated_at: string
      }>
      trace?: unknown
    }>('/posts/' + postId + '/analytics?trace=1')
    return { lifetime: r.lifetime, days: r.days ?? [], trace: normalizeTrace(r.trace) }
  },

  /** GET /api/insights — platform engagement metrics + pipeline health. */
  async getInsights(opts: { lookback_days?: number; max_weeks?: number } = {}): Promise<{
    dau_series: { day: string; dau: number }[]
    stickiness: {
      day: string
      dau: number
      wau: number
      mau: number
      stickiness_dau_mau: number | null
    }[]
    retention: {
      cohort_week: string
      week_offset: number
      cohort_size: number
      active_users: number
      retention_rate: number
    }[]
    funnel: { step: string; users: number; conversion_from_prev: number | null }[]
    pipeline_health: {
      recent: Array<{
        id: string
        job_name: string
        asset_key: string | null
        started_at: string
        ended_at: string | null
        duration_ms: number | null
        rows_in: number | null
        rows_out: number | null
        freshness_watermark: string | null
        status: 'running' | 'success' | 'failed'
        error: string | null
      }>
      by_job: Array<{
        job_name: string
        last_status: 'running' | 'success' | 'failed' | null
        last_started_at: string | null
        last_ended_at: string | null
        last_duration_ms: number | null
        last_freshness_watermark: string | null
        last_error: string | null
        success_count_24h: number
        failed_count_24h: number
      }>
      running_count: number
      failed_count_24h: number
      success_count_24h: number
      contract_rejects_24h: number
    }
    trace: QueryTrace[]
  }> {
    const params = new URLSearchParams({ trace: '1' })
    if (opts.lookback_days) params.set('lookback_days', String(opts.lookback_days))
    if (opts.max_weeks) params.set('max_weeks', String(opts.max_weeks))
    const r = await request<{
      dau_series: { day: string; dau: number }[]
      stickiness: {
        day: string
        dau: number
        wau: number
        mau: number
        stickiness_dau_mau: number | null
      }[]
      retention: {
        cohort_week: string
        week_offset: number
        cohort_size: number
        active_users: number
        retention_rate: number
      }[]
      funnel: { step: string; users: number; conversion_from_prev: number | null }[]
      pipeline_health?: {
        recent: Array<{
          id: string
          job_name: string
          asset_key: string | null
          started_at: string
          ended_at: string | null
          duration_ms: number | null
          rows_in: number | null
          rows_out: number | null
          freshness_watermark: string | null
          status: 'running' | 'success' | 'failed'
          error: string | null
        }>
        by_job: Array<{
          job_name: string
          last_status: 'running' | 'success' | 'failed' | null
          last_started_at: string | null
          last_ended_at: string | null
          last_duration_ms: number | null
          last_freshness_watermark: string | null
          last_error: string | null
          success_count_24h: number
          failed_count_24h: number
        }>
        running_count: number
        failed_count_24h: number
        success_count_24h: number
        contract_rejects_24h: number
      }
      trace?: unknown
    }>('/insights?' + params.toString())
    return {
      dau_series: r.dau_series ?? [],
      stickiness: r.stickiness ?? [],
      retention: r.retention ?? [],
      funnel: r.funnel ?? [],
      pipeline_health: r.pipeline_health ?? {
        recent: [],
        by_job: [],
        running_count: 0,
        failed_count_24h: 0,
        success_count_24h: 0,
        contract_rejects_24h: 0,
      },
      trace: normalizeTrace(r.trace),
    }
  },

  /** GET /api/analytics/dashboard — author top posts. */
  async getAuthorAnalyticsDashboard(limit = 10): Promise<{
    top_by_views: Array<{
      post_id: number
      body: string
      created_at: string
      views: number
      unique_viewers: number
      avg_dwell_ms: number
      total_dwell_ms: number
    }>
    top_by_avg_dwell: Array<{
      post_id: number
      body: string
      created_at: string
      views: number
      unique_viewers: number
      avg_dwell_ms: number
      total_dwell_ms: number
    }>
    trace: QueryTrace[]
  }> {
    const r = await request<{
      top_by_views: Array<{
        post_id: number
        body: string
        created_at: string
        views: number
        unique_viewers: number
        avg_dwell_ms: number
        total_dwell_ms: number
      }>
      top_by_avg_dwell: Array<{
        post_id: number
        body: string
        created_at: string
        views: number
        unique_viewers: number
        avg_dwell_ms: number
        total_dwell_ms: number
      }>
      trace?: unknown
    }>('/analytics/dashboard?limit=' + limit + '&trace=1')
    return {
      top_by_views: r.top_by_views ?? [],
      top_by_avg_dwell: r.top_by_avg_dwell ?? [],
      trace: normalizeTrace(r.trace),
    }
  },
}

export function getApi() {
  return api
}
