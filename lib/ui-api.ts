// REST client for the API routes documented in db/API.md (Database Manager owns app/api/*).
// Auth: the JWT lives in the httpOnly cookie "ms_token", set/cleared by the API.
// The browser sends it automatically on same-origin fetch; client JS never reads,
// stores, or decodes it. The current user comes only from GET /api/auth/me,
// which the server answers after verifying the cookie.

import {
  ApiError,
  type CommentView,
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

  async getFeed(): Promise<Traced<PostView[]> & { next_cursor: string | null }> {
    const r = await request<{ posts: PostView[]; next_cursor: string | null; trace?: unknown }>('/feed?limit=50&trace=1')
    return { data: r.posts ?? [], next_cursor: r.next_cursor ?? null, trace: normalizeTrace(r.trace) }
  },

  async listUsers(): Promise<Traced<SuggestedUser[]>> {
    const r = await request<{ users: SuggestedUser[]; trace?: unknown }>('/users?trace=1')
    return { data: r.users ?? [], trace: normalizeTrace(r.trace) }
  },

  async getProfile(username: string): Promise<Traced<ProfileView>> {
    const r = await request<{ profile: ProfileView; trace?: unknown }>('/users/' + enc(username) + '?trace=1')
    return { data: r.profile, trace: normalizeTrace(r.trace) }
  },

  async getUserPosts(username: string): Promise<Traced<PostView[]>> {
    const r = await request<{ posts: PostView[]; trace?: unknown }>('/users/' + enc(username) + '/posts?trace=1')
    return { data: r.posts ?? [], trace: normalizeTrace(r.trace) }
  },

  async getPost(postId: number): Promise<Traced<PostView>> {
    const r = await request<{ post: PostView; trace?: unknown }>('/posts/' + postId + '?trace=1')
    return { data: r.post, trace: normalizeTrace(r.trace) }
  },

  async getComments(postId: number): Promise<Traced<CommentView[]>> {
    const r = await request<{ comments: CommentView[]; trace?: unknown }>('/posts/' + postId + '/comments?trace=1')
    return { data: r.comments ?? [], trace: normalizeTrace(r.trace) }
  },

  async createPost(body: string): Promise<PostView> {
    const r = await request<{ post: PostView }>('/posts', { method: 'POST', body: JSON.stringify({ body }) })
    return r.post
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
}

export function getApi() {
  return api
}
