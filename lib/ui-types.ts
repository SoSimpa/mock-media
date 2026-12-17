// UI-side types, aligned with db/schema.sql (Database Manager).
// snake_case matches SQL column names so rows map 1:1.

export interface UserRow {
  id: number
  username: string
  email: string
  password_hash: string
  display_name: string
  bio: string | null
  avatar_url: string | null
  created_at: string
  updated_at: string
}

export interface PostRow {
  id: number
  author_id: number
  body: string
  created_at: string
  updated_at: string
}

export interface CommentRow {
  id: number
  post_id: number
  author_id: number
  parent_comment_id: number | null
  body: string
  created_at: string
  updated_at: string
}

export interface LikeRow {
  user_id: number
  post_id: number
  created_at: string
}

export interface FollowRow {
  follower_id: number
  followee_id: number
  created_at: string
}

/** Public projection of a user: never contains password_hash or email. */
export interface PublicUser {
  id: number
  username: string
  display_name: string
  bio: string | null
  avatar_url: string | null
  created_at: string
}

/** Normalized post attachment (image or video). */
export interface MediaItem {
  id: number
  post_id: number
  kind: 'image' | 'video'
  path: string
  mime: string
  position: number
  bytes: number | null
  duration_ms: number | null
  poster_path: string | null
  url: string
  poster_url: string | null
}

export interface PostView {
  id: number
  body: string
  created_at: string
  edited_at: string | null
  media_path: string | null
  media_mime: string | null
  media_url: string | null
  quote_of_post_id: number | null
  quoted_post: PostView | null
  author: PublicUser
  like_count: number
  comment_count: number
  liked_by_me: boolean
  repost_count: number
  reposted_by_me: boolean
  bookmarked_by_me: boolean
  /** Public lifetime view count from ETL rollup (0 until etl:views). */
  view_count: number
  /** Normalized attachments (images + video). Empty when none. */
  media?: MediaItem[]
  /** Ranked For You — "Why am I seeing this?" breakdown. */
  rank_explanation?: RankExplanation | null
}

export interface RankExplanation {
  score: number
  engagement: number
  following: number
  affinity: number
  freshness: number
  seen_penalty: number
  exploration: number
  reasons: string[]
}

export interface CommentView {
  id: number
  post_id: number
  parent_comment_id: number | null
  body: string
  created_at: string
  edited_at: string | null
  author: PublicUser
}

export interface ProfileView {
  user: PublicUser
  follower_count: number
  following_count: number
  post_count: number
  is_following: boolean
  is_me: boolean
  is_blocked_by_me: boolean
  has_blocked_me: boolean
  is_muted_by_me: boolean
}

export interface ConversationView {
  id: number
  created_at: string
  updated_at: string
  other_user: PublicUser
  last_body: string | null
  last_created_at: string | null
  last_sender_id: number | null
  unread_count: number
}

export interface MessageView {
  id: number
  conversation_id: number
  sender_id: number
  body: string
  read_at: string | null
  created_at: string
  sender: PublicUser
}

export interface SuggestedUser extends PublicUser {
  is_following: boolean
  follower_count: number
}

export interface HashtagView {
  id: number
  tag: string
  created_at: string
  post_count: number
}

export type NotificationType = 'like' | 'follow' | 'comment' | 'mention' | 'repost' | 'quote' | 'message'

export interface NotificationView {
  id: number
  type: NotificationType
  post_id: number | null
  comment_id: number | null
  read_at: string | null
  created_at: string
  actor: PublicUser
}

export type FeedTab = 'following' | 'for_you'

export interface SessionUser {
  user: PublicUser
}

/** A SQL statement that backs a view, plus the rows it yields. */
export interface QueryTrace {
  label: string
  sql: string
  params?: Record<string, unknown>
  columns: string[]
  rows: Record<string, unknown>[]
  note?: string
}

export interface Traced<T> {
  data: T
  trace: QueryTrace[]
}

export class ApiError extends Error {
  status: number
  code?: string
  constructor(message: string, status = 400, code?: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

/**
 * Every screen talks to data only through this interface.
 * REST calls to app/api/* (lib/ui-api.ts)
 * as specified in db/API.md, with the JWT in an httpOnly cookie.
 */
