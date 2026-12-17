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
PublicUser    = { id, username, display_name, bio: string|null, avatar_url: string|null, created_at }
PostView      = { id, body, created_at, author: PublicUser, like_count, comment_count, liked_by_me }
CommentView   = { id, post_id, parent_comment_id: number|null, body, created_at, author: PublicUser }
ProfileView   = { user: PublicUser, follower_count, following_count, post_count, is_following, is_me }
SuggestedUser = PublicUser & { is_following, follower_count }
```
`password_hash` and `email` are **never** returned in these shapes.

## Auth

### JWT claims
Header: `{ "alg": "HS256", "typ": "JWT" }`

Payload:
```json
{ "sub": "1", "username": "anton_v", "iss": "mock-media", "iat": 1797454800, "exp": 1797458400 }
```
- `sub`: user id as a string (JWT spec says `sub` is a string).
- `username`: convenience claim for display; the server always re-loads the user by `sub`.
- `iss`: `"mock-media"`; verification checks it.
- `iat` / `exp`: seconds since epoch. Lifetime: 1 hour (`exp = iat + 3600`).
- Verification requires the `exp`, `iat` and `sub` claims (`requiredClaims`) and accepts only `alg: HS256`; a correctly signed token without `exp` is rejected as invalid.
- No email, password, hash, or other sensitive data. JWTs are signed, **not encrypted**: anyone holding the token can base64url-decode the payload.
- Secret: `JWT_SECRET` in `.env.local` (never committed).

Cookie set on signup/login:
`ms_token=<jwt>; HttpOnly; SameSite=Lax; Path=/; Max-Age=3600` (`Secure` added in production).
Logout clears it with `Max-Age=0`. There is no server-side session/refresh table (not in PLAN.md v1); logout removes the cookie, and a copied token stays valid until `exp`.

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

### GET /api/feed?limit=20&cursor=<opaque>&trace=1
Home feed for the viewer: posts by people the viewer follows **plus the viewer's own posts**, newest first by `(created_at DESC, id DESC)`. Logged out: latest posts from everyone (global feed).

Pagination is **keyset** on `(created_at, id)` (replaced the old `before=<post_id>` cursor, which could skip or repeat posts when a post's id order differed from its timestamp order):
- `cursor` is opaque: `base64url("<created_at>|<id>")` of the last post of the previous page. Omit it for the first page.
- The query keeps rows where `(p.created_at, p.id) < (:cursor_created_at, :cursor_id)`.
- Response `200`: `{ "posts": PostView[], "next_cursor": string|null, "trace"?: QueryTrace[] }`. `next_cursor` is `null` on the last page; otherwise pass it back as `?cursor=`.
- `limit` default 20, max 50 (clamped). Invalid `limit` (non-integer, < 1) or malformed `cursor`: `400 VALIDATION_ERROR`.

Example: `GET /api/feed?limit=10` returns `next_cursor: "MjAyNi0xMi0xNFQyMjo0MDowMC4wMDBafDE4"`; next page `GET /api/feed?limit=10&cursor=MjAyNi0xMi0xNFQyMjo0MDowMC4wMDBafDE4`.

Notes on the implemented routes:
- Trace: `trace` is included only when `?trace=1`.
- Mutations (POST/PUT/DELETE) reject requests whose `Origin` header does not match the host (`403 FORBIDDEN`), as a CSRF defense on top of `SameSite=Lax`. Requests without an `Origin` header (curl, server-to-server) are allowed.
- Unknown routes/ids return the JSON error shape with `404 NOT_FOUND`.

### POST /api/posts  (auth)
Request: `{ "body": "Hello world" }` (1–280 chars after trim). Response `201`: `{ "post": PostView }`.

### GET /api/posts/:id?trace=1
Response `200`: `{ "post": PostView, "trace"?: QueryTrace[] }`. `404 NOT_FOUND` if missing.

### DELETE /api/posts/:id  (auth, author only)
Response `200`: `{ "ok": true, "trace": QueryTrace[] }`. `403 FORBIDDEN` if not the author. Comments and likes on the post are removed by `ON DELETE CASCADE`; the `trace` includes the ownership check, the DELETE, and **actual** pre-delete row counts for likes and comments that SQLite cascades.

### GET /api/posts/:id/comments?trace=1
Response `200`: `{ "comments": CommentView[], "trace"?: QueryTrace[] }`. Comments are ordered by a **recursive CTE** (parents followed by replies; `depth` in the trace rows). Replies have `parent_comment_id` set; the UI may still nest them for display.

### POST /api/posts/:id/comments  (auth)
Request: `{ "body": "Nice!", "parent_comment_id": null }` (`parent_comment_id` optional; must be a comment on the same post).
Response `201`: `{ "comment": CommentView, "trace": QueryTrace[] }` (insert SQL + recursive-CTE thread after insert). Errors: `400`, `404` (post or parent missing).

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

### GET /api/users/:username/posts?trace=1
Response `200`: `{ "posts": PostView[], "trace"?: QueryTrace[] }`, newest first.

### GET /api/users/:username/followers and GET /api/users/:username/following
Response `200`: `{ "users": SuggestedUser[] }`.

### PUT /api/users/:username/follow  (auth)
Idempotent follow. Response `200`: `{ "username": "maya_chen", "is_following": true, "follower_count": 5, "trace": QueryTrace[] }`.
### DELETE /api/users/:username/follow  (auth)
Idempotent unfollow. Response `200`: `{ "username": "maya_chen", "is_following": false, "follower_count": 4, "trace": QueryTrace[] }`.
Both map to `setFollow(username, following)`. `400 VALIDATION_ERROR` when following yourself; `404` unknown user.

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
| GET /api/feed | `getFeed` |
| GET /api/users | `listUsers` |
| GET /api/users/:username | `getProfile` |
| GET /api/users/:username/posts | `getUserPosts` |
| GET /api/posts/:id | `getPost` |
| GET /api/posts/:id/comments | `getComments` |
| POST /api/posts | `createPost` |
| POST /api/posts/:id/comments | `createComment` |
| PUT/DELETE like | `likePost` / `unlikePost` |
| PUT/DELETE follow | `followUser` / `unfollowUser` |
