# Mock Media — API Contract (v1)

Owner: Database Manager. Audience: UI Engineer (replace stub data in `lib/ui-stubs.ts` with `fetch` calls to these routes) and Bug Tester.
Status: contract for Milestone 2 wire-up. Shapes mirror `lib/ui-types.ts` (`PublicUser`, `PostView`, `CommentView`, `ProfileView`, `SuggestedUser`, `QueryTrace`, `Traced`).

## Conventions

- Base path: `/api`. JSON request and response bodies, `Content-Type: application/json`.
- Field names are **snake_case**, matching SQL column names.
- Timestamps are ISO-8601 UTC strings, e.g. `"2026-12-16T18:00:00.000Z"`.
- Auth: JWT (HS256) in an **httpOnly** cookie named `ms_token`. The browser sends it automatically on same-origin `fetch`; JS cannot read it. Do not store tokens in localStorage.
- `viewer` below means the user id from the verified cookie, or `null` when logged out. Read endpoints work logged out (`liked_by_me`/`is_following` are then `false`). Write endpoints require login.
- Errors always look like:
  ```json
  { "error": { "code": "VALIDATION_ERROR", "message": "Human readable message", "field": "email" } }
  ```
  `field` is optional. Codes: `VALIDATION_ERROR` (400), `INVALID_CREDENTIALS` (401), `UNAUTHENTICATED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `CONFLICT` (409), `RATE_LIMITED` (429), `INTERNAL` (500).
- Educational tracing: any GET that returns data for a screen accepts `?trace=1` and then adds a `trace` array of `QueryTrace` objects (the SQL text, bound parameter names, and result rows) for the Under the Hood panel. Write actions that mutate data (**DELETE post**, **POST comment**, **like/unlike**, **follow/unfollow**) always return a `trace` array of the SQL that actually ran (including real `ON DELETE CASCADE` counts and the recursive-CTE comment thread). The SQL strings are also exported from `lib/db.ts` as `SQL`.
- Expired JWT on write routes: `401 UNAUTHENTICATED` with message `Your session has expired. Please log in again.` (distinct from a missing/invalid cookie's generic auth message).
- Login and signup are rate-limited in-memory per client IP (login 20/min, signup 40/min). Exceeding the limit returns `429 RATE_LIMITED`. Set `RATE_LIMIT_DISABLED=1` only in automated test servers that hammer auth.

## Shared shapes

```ts
PublicUser         = { id, username, display_name, bio: string|null, avatar_url: string|null, created_at }
MediaItem          = { id, post_id, kind: "image"|"video", path, mime, position, bytes, duration_ms, poster_path, url, poster_url }
PostView           = { id, body, created_at, edited_at: string|null, media_path, media_mime, media_url, quote_of_post_id, quoted_post: PostView|null, author: PublicUser, like_count, comment_count, liked_by_me, repost_count, reposted_by_me, bookmarked_by_me, view_count, media: MediaItem[] }
CommentView        = { id, post_id, parent_comment_id: number|null, body, created_at, edited_at: string|null, author: PublicUser }
ProfileView        = { user: PublicUser, follower_count, following_count, post_count, is_following, is_me, is_blocked_by_me, has_blocked_me, is_muted_by_me }
ConversationView   = { id, created_at, updated_at, other_user: PublicUser, last_body, last_created_at, last_sender_id, unread_count }
MessageView        = { id, conversation_id, sender_id, body, read_at, created_at, sender: PublicUser }
SuggestedUser      = PublicUser & { is_following, follower_count }
HashtagView        = { id, tag, created_at, post_count }
NotificationView   = { id, type, post_id: number|null, comment_id: number|null, read_at: string|null, created_at, actor: PublicUser }
```
`password_hash` and `email` are **never** returned in these shapes.

## Auth

### JWT claims
Header: `{ "alg": "HS256", "typ": "JWT" }`

Payload:
```json
{ "sub": "1", "username": "anton_v", "tv": 0, "iss": "mock-media", "iat": 1797454800, "exp": 1797458400 }
```
- `sub`: user id as a string (JWT spec says `sub` is a string).
- `username`: convenience claim for display; the server always re-loads the user by `sub`.
- `tv`: `users.token_version` at issue time. Password change/reset bumps the column; cookies with a stale `tv` are treated as logged out / session expired.
- `iss`: `"mock-media"`; verification checks it.
- `iat` / `exp`: seconds since epoch. Lifetime: 1 hour (`exp = iat + 3600`).
- Verification requires the `exp`, `iat` and `sub` claims (`requiredClaims`) plus integer `tv >= 0`, and accepts only `alg: HS256`; a correctly signed token without `exp` is rejected as invalid.
- No email, password, hash, or other sensitive data. JWTs are signed, **not encrypted**: anyone holding the token can base64url-decode the payload.
- Secret: `JWT_SECRET` in `.env.local` (never committed).

Cookie set on signup/login:
`ms_token=<jwt>; HttpOnly; SameSite=Lax; Path=/; Max-Age=3600` (`Secure` added in production).
Logout clears it with `Max-Age=0`. Password change/reset bumps `token_version` so other sessions fail; a copied token stays valid until `exp` or until `tv` no longer matches.

### POST /api/auth/signup
Request:
```json
{ "username": "new_user", "email": "new@example.com", "display_name": "New User", "password": "password123" }
```
Validation (helpers in `lib/auth.ts`):
- `username`: 3–30 chars `[a-z0-9_]`, lowercased server-side (`isValidUsername`).
- `email`: lowercased, then checked with `isValidEmail`: `^[a-z0-9_%+-]+(?:\.[a-z0-9_%+-]+)*@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}$`, no `..`, 6–254 chars. Rejects spaces, `<>`, quotes, multiple `@`, missing dot/TLD (e.g. `g@x.<script>`, `h k@x.com`). The schema CHECK is a backstop.
- `display_name`: 1–50 chars after trim.
- `password`: **8–72 UTF-8 bytes** (not characters; an emoji is 4 bytes), checked with `validatePassword` / `passwordByteLength`. bcrypt silently truncates input past 72 bytes, so longer passwords are rejected with `400 VALIDATION_ERROR` (`field: "password"`) instead of being truncated. `hashPassword` throws `PasswordError` outside that range.
- Optional `avatar_url` (if accepted at signup or profile edit): `isValidAvatarUrl` — only `http://` or `https://` URLs, or a site-relative path starting with a single `/`. `javascript:`, `data:`, and protocol-relative `//host` are rejected (`null`/empty allowed). Backslashes, whitespace, and control characters are also rejected (BUG-008: browsers treat `\` as `/`, so `/\evil.com` would act like `//evil.com`). The schema has the same allow-list as a CHECK.

Response `201` + `Set-Cookie`:
```json
{
  "user": { "id": 11, "username": "new_user", "display_name": "New User", "bio": null, "avatar_url": null, "created_at": "2026-12-16T23:30:00.000Z" },
  "under_the_hood": {
    "algorithm": "bcrypt",
    "cost": 10,
    "salt": "med6V2QdzUWve9WKX45wpu",
    "hash": "$2b$10$med6V2QdzUWve9WKX45wpui3WLDzJu5ZQ81HqWq/E1RtiN02HRHa2",
    "stored_in": "users.password_hash"
  }
}
```
`under_the_hood` exists for the educational panel (it shows the hash that was stored, never the plaintext echoed back). Errors: `400 VALIDATION_ERROR`; `409 CONFLICT` if username or email is taken (`field` says which).

### POST /api/auth/login
Request: `{ "username": "anton_v", "password": "password123" }` — `username` may also be the email.
Response `200` + `Set-Cookie`:
```json
{
  "user": { "id": 1, "username": "anton_v", "display_name": "Anton Vulaj", "bio": "...", "avatar_url": null, "created_at": "2026-11-01T14:02:11.000Z" },
  "under_the_hood": {
    "password_check": { "algorithm": "bcrypt", "cost": 10, "stored_hash": "$2b$10$...", "match": true },
    "jwt": { "header": { "alg": "HS256", "typ": "JWT" }, "payload": { "sub": "1", "username": "anton_v", "iss": "mock-media", "iat": 1797454800, "exp": 1797458400 } }
  }
}
```
Errors: `401 INVALID_CREDENTIALS` with the same message for unknown user and wrong password (don't reveal which).

### POST /api/auth/logout
No body. Response `200`: `{ "ok": true }` + cookie cleared. Idempotent.

### GET /api/auth/me
Response `200`: `{ "user": PublicUser }` when the cookie holds a valid token.
Logged out / expired / tampered token: `200` with `{ "user": null }` (matches `me(): Promise<PublicUser | null>`).

### GET /api/auth/inspect  (educational, demo only)
Lets the Under the Hood panel show the decoded token without exposing it to JS otherwise. The server reads the httpOnly cookie and returns decoded parts:
```json
{ "token_state": "valid", "header": { "alg": "HS256", "typ": "JWT" }, "payload": { "sub": "1", "...": "..." }, "signature": "<base64url>", "expires_at": "2026-12-16T20:00:00.000Z" }
```
`token_state`: `"logged_out" | "valid" | "expired" | "invalid"`. The raw token is not returned.

Demo accounts: every seeded user has password `password123` (e.g. `anton_v`).

## Feed and posts

### GET /api/feed?limit=20&cursor=<opaque>&tab=following|for_you&trace=1
Home feed tabs:

| `tab` | Behavior |
|---|---|
| `following` (default when logged in) | Chronological posts by followees **plus own** — keyset on `(created_at, id)`. Logged out → empty + trace note. |
| `for_you` (default when logged out) | Ranked discovery (engagement + affinity + time decay). Cursor is a **ranked snapshot** `base64url("r\|<snapshot_id>\|<position>")`. Posts may include `rank_explanation` (“Why am I seeing this?”). See `docs/scoring.md`. |

- Response `200`: `{ "posts": PostView[], "next_cursor": string|null, "tab": "following"|"for_you", "trace"?: QueryTrace[] }`.
- `limit` default 20, max 50. Invalid `limit` / `cursor` / `tab`: `400 VALIDATION_ERROR`.

Example: `GET /api/feed?limit=10&tab=following` uses chrono cursors; `tab=for_you` freezes order in `ranked_feed_snapshots` for stable load-more.

Notes on the implemented routes:
- Trace: `trace` is included only when `?trace=1`.
- Mutations (POST/PUT/DELETE) reject requests whose `Origin` header does not match the host (`403 FORBIDDEN`), as a CSRF defense on top of `SameSite=Lax`. Requests without an `Origin` header (curl, server-to-server) are allowed.
- Unknown routes/ids return the JSON error shape with `404 NOT_FOUND`.

### POST /api/posts  (auth)
Request: `{ "body": "Hello world", "media_path"?: string, "media_mime"?: "image/jpeg"|"image/png"|"image/webp"|"image/gif"|"video/mp4"|"video/webm", "media"?: MediaInsert[], "quote_of_post_id"?: number }` (1–280 chars after trim).
- `media_path` / `media_mime` must be set together and reference a file you just uploaded under `posts/<yourUserId>/…` via `POST /api/uploads`.
- Optional `media` array (≤8) writes normalized `media` rows (images + video, position, duration_ms, poster_path). Video is stored primarily in `media`; legacy `posts.media_*` mirrors the first image when present.
- `quote_of_post_id` creates a quote post (notifies the original author with type `quote`).
Response `201`: `{ "post": PostView }`.

### GET /api/posts/:id?trace=1
Response `200`: `{ "post": PostView, "trace"?: QueryTrace[] }`. `404 NOT_FOUND` if missing.

### PATCH /api/posts/:id  (auth, author only)
Request: `{ "body": "Updated text" }` (1–280 chars after trim). Sets `edited_at` / `updated_at`, clears and re-extracts `#hashtags` / `@mentions` from the new body.
Response `200`: `{ "post": PostView, "trace": QueryTrace[] }`. `403 FORBIDDEN` if not the author. `404` if missing.

### DELETE /api/posts/:id  (auth, author only)
Response `200`: `{ "ok": true, "trace": QueryTrace[] }`. `403 FORBIDDEN` if not the author. Comments and likes on the post are removed by `ON DELETE CASCADE`; the `trace` includes the ownership check, the DELETE, and **actual** pre-delete row counts for likes and comments that SQLite cascades.

### GET /api/posts/:id/comments?trace=1
Response `200`: `{ "comments": CommentView[], "trace"?: QueryTrace[] }`. Comments are ordered by a **recursive CTE** (parents followed by replies; `depth` in the trace rows). Replies have `parent_comment_id` set; the UI may still nest them for display.

### POST /api/posts/:id/comments  (auth)
Request: `{ "body": "Nice!", "parent_comment_id": null }` (`parent_comment_id` optional; must be a comment on the same post).
Response `201`: `{ "comment": CommentView, "trace": QueryTrace[] }` (insert SQL + recursive-CTE thread after insert). Errors: `400`, `404` (post or parent missing).

### PATCH /api/comments/:id  (auth, author only)
Request: `{ "body": "Edited reply" }`. Sets `edited_at` and re-extracts `@mentions`.
Response `200`: `{ "comment": CommentView, "trace": QueryTrace[] }`. `403` / `404` as for posts.

### DELETE /api/comments/:id  (auth, author only)
Response `200`: `{ "ok": true, "post_id": 1, "trace": QueryTrace[] }`. Nested replies cascade via `ON DELETE CASCADE`; the trace includes pre-delete reply counts.

## Likes

### PUT /api/posts/:id/like  (auth)
Idempotent like. Response `200`: `{ "post_id": 1, "liked_by_me": true, "like_count": 5, "trace": QueryTrace[] }` (`INSERT … ON CONFLICT DO NOTHING`).
### DELETE /api/posts/:id/like  (auth)
Idempotent unlike. Response `200`: `{ "post_id": 1, "liked_by_me": false, "like_count": 4, "trace": QueryTrace[] }` (`DELETE FROM likes …`).
Both map to `setLike(postId, liked)`. `404` if the post doesn't exist.

## Profiles and follows

### GET /api/users?trace=1
Suggested users (everyone except the viewer), with follow state. Response `200`: `{ "users": SuggestedUser[], "trace"?: QueryTrace[] }`.

### GET /api/users/:username?trace=1
Response `200`: `{ "profile": ProfileView, "trace"?: QueryTrace[] }`. `404` if unknown. Usernames are case-insensitive (stored lowercase).

### PATCH /api/users/:username  (auth, self only)
Edit profile fields. Request: `{ "display_name": "…", "bio": "…" | null, "avatar_url": "https://…" | "/path.png" | null }`.
- `display_name`: 1–50 chars after trim (required).
- `bio`: optional, max 280; empty/null clears.
- `avatar_url`: optional http(s) or site-relative path (`isValidAvatarUrl`), including `/api/media/avatars/…` from `POST /api/uploads`; empty/null clears.
Response `200`: `{ "profile": ProfileView, "trace": QueryTrace[] }`. `403` if the path username is not the session user.

### GET /api/users/:username/posts?trace=1
Response `200`: `{ "posts": PostView[], "trace"?: QueryTrace[] }`, newest first.

### GET /api/users/:username/followers and GET /api/users/:username/following
Response `200`: `{ "users": SuggestedUser[], "trace"?: QueryTrace[] }` when `?trace=1`.

### PUT /api/users/:username/follow  (auth)
Idempotent follow. Response `200`: `{ "username": "maya_chen", "is_following": true, "follower_count": 5, "trace": QueryTrace[] }`.
### DELETE /api/users/:username/follow  (auth)
Idempotent unfollow. Response `200`: `{ "username": "maya_chen", "is_following": false, "follower_count": 4, "trace": QueryTrace[] }`.
Both map to `setFollow(username, following)`. `400 VALIDATION_ERROR` when following yourself; `404` unknown user.

## Search (FTS5)

### GET /api/search?q=<text>&type=all|users|posts|hashtags&limit=20&trace=1
Full-text search via SQLite FTS5 (`users_fts`, `posts_fts`, `hashtags_fts`). The client `q` is tokenized into a safe FTS expression (operators stripped; tokens become prefix terms joined with `AND`) and bound as `@q` — never concatenated into SQL.

Response `200`:
```json
{
  "q": "sqlite",
  "fts_query": "sqlite*",
  "users": SuggestedUser[],
  "posts": PostView[],
  "hashtags": [{ "id": 1, "tag": "sqlite", "created_at": "…", "post_count": 3 }],
  "trace"?: QueryTrace[]
}
```
`fts_query` is what Under the Hood shows. Empty/operator-only `q` → empty result sets + explanatory traces. `q` max 200 chars.

### GET /api/hashtags/trending?limit=10&trace=1
Time-windowed (default 168h), recent-weighted trending (`≤24h×4`, `≤72h×2`, else `×1`). Response `{ "hashtags": HashtagView[], "trace"?: QueryTrace[] }`.

### GET /api/hashtags/:tag/posts?limit=20&cursor=<opaque>&trace=1
UI page: `/tags/:tag` (legacy `/hashtag/:tag` redirects).
Posts tagged with `#tag` (keyset-paged). Response `{ "tag", "posts", "next_cursor", "trace"? }`.

Creating a post extracts `#hashtags` into `hashtags` / `post_hashtags` and `@mentions` into `mentions` (+ mention notifications).

## Notifications

Types: `like`, `follow`, `comment`, `mention`, `repost`, `quote` (also seed demos: `message`). Recipient ≠ actor (CHECK). Written as side effects of like / follow / comment / @mention / repost / quote (only when the insert actually changes a row).

### GET /api/notifications?limit=20&cursor=<opaque>&trace=1  (auth)
Keyset inbox for the viewer. Response:
```json
{ "notifications": NotificationView[], "next_cursor": string|null, "unread_count": 3, "trace"?: QueryTrace[] }
```
`NotificationView = { id, type, post_id, comment_id, read_at, created_at, actor: PublicUser }`.

### GET /api/notifications/unread-count?trace=1  (auth)
`{ "unread_count": number, "trace"?: QueryTrace[] }` — for the nav badge. Refresh on navigation (no websocket/realtime).

### POST /api/notifications/read  (auth)
Mark read. Empty body / `{}` → all unread; `{ "ids": [1,2] }` → those ids. Response `{ "ok": true, "marked": n, "unread_count": n, "trace": QueryTrace[] }` (always includes trace). CSRF Origin check applies.

## Educational DB inspection

### GET /api/debug/users-table
**Never available in production** (`404 NOT_FOUND`).

Non-production behavior:
1. `DEBUG_ENDPOINTS=1` → full users table `QueryTrace` (all rows, includes `password_hash`).
2. Else if logged in → **own row only** (`WHERE id = @viewer`), so Under the Hood can show the stored bcrypt hash without the debug flag.
3. Else → empty `QueryTrace` with a note explaining `DEBUG_ENDPOINTS=1` or logging in.

`?trace=1` output on normal endpoints never includes `password_hash`.

Full-table example:
```json
{ "label": "users table", "sql": "SELECT id, username, email, password_hash, display_name, created_at FROM users ORDER BY id", "columns": ["id","username","email","password_hash","display_name","created_at"], "rows": [ ... ], "note": "Only bcrypt hashes are stored." }
```
Demo only; would be removed or admin-gated in a real app.

## Route → helper map (lib/db.ts, lib/auth.ts)

| Route | Helper |
|---|---|
| signup / login | `findUserForLogin`, `createUser`, `hashPassword`, `verifyPassword`, `signJwt` |
| me / any auth check | `verifyJwt`, `getUserById` |
| GET /api/feed | `getFeed` (`tab`: following / for_you) |
| GET /api/search | `searchUsers`, `searchPosts`, `searchHashtags`, `buildFtsQuery` |
| GET /api/hashtags/trending | `getTrendingHashtags` |
| GET /api/hashtags/:tag/posts | `getPostsByHashtag` |
| GET /api/notifications | `getNotifications` |
| GET /api/notifications/unread-count | `getUnreadNotificationCount` |
| POST /api/notifications/read | `markNotificationsRead` |
| GET /api/users | `listUsers` |
| GET /api/users/:username | `getProfile` |
| PATCH /api/users/:username | `updateProfile` |
| GET /api/users/:username/posts | `getUserPosts` |
| GET /api/users/:username/followers | `getFollowers` |
| GET /api/users/:username/following | `getFollowing` |
| GET /api/posts/:id | `getPost` |
| PATCH /api/posts/:id | `updatePost` (sets `edited_at`, re-links tags/mentions) |
| GET /api/posts/:id/comments | `getComments` |
| POST /api/posts | `createPost` (also hashtags + @mentions) |
| POST /api/posts/:id/comments | `createComment` (comment notification + @mentions) |
| PATCH /api/comments/:id | `updateComment` |
| DELETE /api/comments/:id | `deleteComment` |
| PUT/DELETE like | `likePost` / `unlikePost` (like notification on new like) |
| PUT/DELETE repost | `repostPost` / `unrepostPost` (repost notification on new repost) |
| PUT/DELETE bookmark | `bookmarkPost` / `unbookmarkPost` |
| GET /api/bookmarks | `getBookmarks` |
| POST /api/uploads | `savePostMediaUpload` / `saveImageUpload` (`lib/uploads.ts`) |
| GET /api/media/… | `readUpload` |
| PUT/DELETE follow | `followUser` / `unfollowUser` (follow notification on new follow) |
| GET/POST /api/conversations | `listConversations` / `openConversation` |
| GET/POST /api/conversations/:id/messages | `getMessages` / `sendMessage` (message notification) |
| PUT/DELETE block | `blockUser` / `unblockUser` |
| PUT/DELETE mute | `muteUser` / `unmuteUser` |
| POST /api/posts/:id/report | `reportPost` |

## Media uploads (local disk)

### POST /api/uploads  (auth)
`multipart/form-data` with `file` (required), optional `purpose` = `post` | `avatar` (default `post`), and optional `poster` image for video.
- Images (magic-byte sniffed): `image/jpeg`, `image/png`, `image/webp`, `image/gif` — max 2 MB.
- Video (post purpose only): `video/mp4` (ftyp) / `video/webm` (EBML) — max 50 MB; MP4 duration ≤ 3 minutes when `mvhd` is parseable (no ffmpeg). Optional poster image.
- Stored under gitignored `uploads/<purpose>s/<userId>/<uuid>.<ext>`.
Response `201`: `{ "media_path", "media_mime", "url", "bytes", "kind", "duration_ms", "poster_path", "poster_url", "purpose", "trace" }` where `url` is `/api/media/<media_path>`.

### GET /api/media/[...path]
Serves a stored upload. Path must match `posts|avatars/<userId>/<uuid>.(jpg|png|webp|gif|mp4|webm)`. Path traversal / wrong type → `404`. Headers: `X-Content-Type-Options: nosniff`, `Content-Disposition: inline`.

### Normalized `media` table
Posts may have multiple attachments (`media.position`). Each row has `kind` (`image`|`video`), `path`, `mime`, optional `bytes` / `duration_ms` / `poster_path`. `PostView.media` is filled from `SELECT … FROM media WHERE post_id = ? ORDER BY position`. Cascades on post delete.

## Reposts, quotes, bookmarks

### PUT /api/posts/:id/repost  (auth) / DELETE /api/posts/:id/repost  (auth)
Idempotent repost / unrepost (`INSERT … ON CONFLICT DO NOTHING` / `DELETE`). Response `{ "post_id", "reposted_by_me", "repost_count", "trace" }`. New repost notifies the author (`type: repost`) when actor ≠ author.

Quotes are normal posts with `quote_of_post_id` set via `POST /api/posts` (see above). `PostView.quoted_post` is filled one level deep.

### PUT /api/posts/:id/bookmark  (auth) / DELETE /api/posts/:id/bookmark  (auth)
Idempotent save / unsave. Response `{ "post_id", "bookmarked_by_me", "trace" }`. Private — no notification.

### GET /api/bookmarks?limit=20&cursor=<opaque>&trace=1  (auth)
Viewer's saved posts, newest bookmark first (keyset on bookmark `created_at` + `post_id`). Response `{ "posts", "next_cursor", "trace"? }`.

`PostView` also includes `media_path`, `media_mime`, `media_url`, `quote_of_post_id`, `quoted_post`, `repost_count`, `reposted_by_me`, `bookmarked_by_me`.

## Direct messages (1:1, refresh-based)

No websockets / SSE. Clients list and open threads, then refresh (or re-navigate) to poll.

### GET /api/conversations?trace=1  (auth)
Viewer's 1:1 threads, newest `updated_at` first. Response:
```json
{ "conversations": ConversationView[], "trace"?: QueryTrace[] }
```
`ConversationView = { id, created_at, updated_at, other_user: PublicUser, last_body, last_created_at, last_sender_id, unread_count }`.

### POST /api/conversations  (auth)
Open or create a thread. Request `{ "username": "maya_chen" }`.
Response `200` (existing) or `201` (created): `{ "conversation": ConversationView, "created": boolean, "trace": QueryTrace[] }`.
Errors: `400` messaging yourself; `403` if a block exists either way; `404` unknown user.

### GET /api/conversations/:id/messages?limit=50&cursor=<opaque>&mark_read=1&trace=1  (auth)
Keyset page of messages (query newest-first; response array is chronological). Member-only.
By default marks inbound unread messages as read (`mark_read=0` to skip).
Response `{ "messages": MessageView[], "next_cursor", "marked_read", "trace"? }`.
`MessageView = { id, conversation_id, sender_id, body, read_at, created_at, sender: PublicUser }`.

### POST /api/conversations/:id/messages  (auth)
Request `{ "body": "Hello" }` (1–2000 chars). Touches `conversations.updated_at` and inserts a `message` notification for the recipient.
Response `201`: `{ "message": MessageView, "trace": QueryTrace[] }`. `403` if blocked.

## Moderation (block / mute / report)

Feed/search/hashtag discovery filters out authors the viewer **blocked**, who **blocked** the viewer, or the viewer **muted**. Profile pages still load; user posts are hidden when a block exists either way (mute alone does not hide the profile timeline).

### PUT /api/users/:username/block  (auth) / DELETE  (auth)
Idempotent block / unblock. Block also deletes follow edges both ways.
Response `{ "username", "is_blocked_by_me", "trace" }`. Cannot block yourself (`400`).

### PUT /api/users/:username/mute  (auth) / DELETE  (auth)
Idempotent mute / unmute (feed filter only; DMs/profile still allowed).
Response `{ "username", "is_muted_by_me", "trace" }`.

### POST /api/posts/:id/report  (auth)
Request `{ "reason": "…" }` (1–500 chars). Stores a `reports` row with `post_id` + `reported_user_id` (author). Demo only — no admin queue or auto-takedown.
Response `201`: `{ "report": { id, reporter_id, reported_user_id, post_id, comment_id, reason, created_at }, "trace" }`.
Cannot report your own post (`400`).

`ProfileView` also includes `is_blocked_by_me`, `has_blocked_me`, `is_muted_by_me`.

| Route | Helper |
|---|---|
| GET/POST /api/conversations | `listConversations` / `openConversation` |
| GET/POST …/messages | `getMessages` / `sendMessage` |
| PUT/DELETE block | `blockUser` / `unblockUser` |
| PUT/DELETE mute | `muteUser` / `unmuteUser` |
| POST report | `reportPost` |

## View analytics (Milestone 2.5)

Local-only pipeline: IntersectionObserver client → append-only `view_events` → `npm run etl:views` → `post_stats_daily` / `post_stats_lifetime`. Authors see aggregates only (never who-viewed). Public `PostView.view_count` is the cheap lifetime rollup (0 until ETL runs). See `db/EXPLAIN_ANALYTICS.md`.

### POST /api/analytics/events
Batch ingest (auth optional). Rate-limited (~120 batches/min/IP). **Contract `schema_version: 1` required.**
Request:
```json
{
  "schema_version": 1,
  "events": [
    {
      "event_id": "e_<uuid>",
      "post_id": 1,
      "session_id": "s_<id>",
      "surface": "feed|profile|post",
      "started_at": "2026-12-10T12:00:00.000Z",
      "dwell_ms": 2500
    }
  ]
}
```
- Max 50 events/batch. `event_id` / `session_id`: 8–64 `[A-Za-z0-9_-]`.
- `dwell_ms`: integer 0–300000 (5 min cap). `viewer_id` must **not** be sent — taken from the JWT cookie when present.
- Idempotent: `INSERT OR IGNORE` on `event_id`. Missing `post_id` rows are skipped (counted in `rejected_missing_post`).
- **Soft contract rejects:** per-event shape failures are written to `analytics_event_dead_letters` and counted as `rejected_contract`; valid siblings still ingest. Missing/unsupported `schema_version` or empty/oversized batch → `400` (also dead-lettered as a poison pill).
- Response `200`: `{ ok, schema_version, batch_id, accepted, duplicates, rejected_missing_post, rejected_contract, trace? }`. Also accepts `sendBeacon` (`text/plain` / bare JSON). See `docs/contracts.md`. Pipeline health on `/insights` shows `contract_rejects_24h`.

### GET /api/posts/:id/analytics?trace=1  (auth, author only)
Response `200`: `{ post_id, lifetime: PostStats, days: PostStatsDaily[], trace? }`.
`403 FORBIDDEN` if not the author. `404` if missing. No viewer identity list is ever returned.

### GET /api/analytics/dashboard?limit=10&trace=1  (auth)
Author top posts by views and by avg dwell (from `post_stats_lifetime`).
Response `200`: `{ top_by_views, top_by_avg_dwell, trace? }`.

### GET /api/insights?lookback_days=28&max_weeks=8&trace=1  (auth)
Platform engagement metrics from SQLite activity unions (posts/likes/comments/follows/logged-in views):
- `dau_series`, `stickiness` (DAU/WAU/MAU + DAU/MAU),
- `retention` (weekly signup cohorts × week_offset),
- `funnel` (signup → first_post → first_like_received → first_follower),
- `pipeline_health` — recent `pipeline_runs` rows + per-job last status / 24h counts
  (run id, job/asset, start/end, duration, rows in/out, freshness watermark, status, error).
Response includes `trace` when `?trace=1` for Under the Hood (includes pipeline SQL). UI: `/insights`.

### Scripts
| Command | Purpose |
|---|---|
| `npm run seed:views -- --count=100000` | Synthetic realistic `view_events` |
| `npm run bench:views -- --write-docs` | 5M (or `--count=10M`) scale bench → `docs/benchmarks.md`; datasets gitignored |
| `npm run seed:engagement -- --weeks=8` | Multi-week likes/views + staggered signups |
| `npm run etl:views` | Python incremental watermark ETL (idempotent); writes `pipeline_runs`; `etl:views:ts` = legacy |
| `npm run etl:views -- --rebuild` | Full recompute (`--backfill` alias) |
| `npm run dq:views` | Python DQ checks — exits non-zero on failure; writes `pipeline_runs` |
| `npm run etl:interest` | Python `user_interest` + engagement counters; writes `pipeline_runs` |
| `npm run warehouse:build` | dbt-duckdb → DuckDB/Parquet star schema; writes `pipeline_runs` |

## Skips (this surface)

- **Link previews** for URLs in post/comment bodies are skipped: they would require fetching arbitrary remote URLs server-side.
- **Realtime DMs / live notifications** — refresh/navigation only (local beta). A future live-service overhaul would add push/websockets.
- **Who-viewed lists** — intentionally omitted for privacy; authors get aggregates only.

## Settings + account recovery

### POST /api/settings/account/username (auth)
`{ "username", "password" }` — re-enter current password; uniqueness; re-issues JWT with new username.

### POST /api/settings/account/password (auth)
`{ "current_password", "new_password" }` — strength score ≥ strong; bcrypt; bumps `token_version`; re-issues JWT.

### POST /api/auth/forgot-password
`{ "email"? , "username"? }` — always the same success message (no enumeration). Rate-limited. Queues `email_outbox` + hashed `password_reset_tokens` (~30 min, single use).

### POST /api/auth/forgot-username
`{ "email" }` — same generic message; outbox body includes username when found.

### POST /api/auth/reset-password
`{ "token", "new_password" }` — redeem hashed token; strength; bcrypt; bump `token_version`.

### GET /api/dev/outbox?trace=1
Fake mailbox. Enabled when `NODE_ENV !== "production"` or `DEBUG_ENDPOINTS=1`.

### GET/PUT /api/settings/appearance
Prefs: `theme` (light|dark|system), `text_size` (s|default|l|xl), `reduced_motion`, `high_contrast`, `density` (comfortable|compact). Logged-in → `user_settings` + `mm_prefs` cookie; logged-out → cookie only.
