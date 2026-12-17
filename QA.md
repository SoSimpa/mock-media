# Mock Media — QA Test Plan & Bug Log (Milestones 1–2)

Owner: Bug Tester. Aligned with `PLAN.md` (locked stack: Next.js 16 App Router + TypeScript, SQLite via `better-sqlite3` with raw SQL, `bcryptjs` cost 10, JWT HS256 via `jose` in the httpOnly `ms_token` cookie).

Status legend: **PASS** verified · **FAIL** bug logged · **PENDING** code not landed yet · **WATCH** design risk to re-check at wire-up.

## 0. How to run

| Command | What |
|---|---|
| `npm test` | Vitest unit/API tests (`tests/unit/**/*.test.ts`) |
| `npm run test:watch` | Vitest watch mode |
| `npm run build && npm run test:e2e` | Playwright UI tests (`tests/e2e/`) against `next start` on 127.0.0.1:3100 |
| `E2E_DEV=1 npm run test:e2e` | Same, but against `next dev` |
| `npx playwright test --project=mobile-chrome` | Phone viewport only (Pixel 5; `tests/e2e/mobile-critical.spec.ts`) |

`tests/unit/api-security.test.ts` starts its own `next start` on 127.0.0.1:3111 (override with `QA_API_PORT`) with a throwaway DB in `/tmp`, so `npm run build` must run first. Playwright uses a fresh throwaway DB in `/tmp` (`E2E_DATABASE_PATH` to override) and never reuses an existing server.

Vitest is restricted to `tests/unit` so it never picks up Playwright specs. Playwright projects: **chromium** (Desktop Chrome; ignores `mobile-critical.spec.ts`) and **mobile-chrome** (Pixel 5; only that file). Browsers: Chromium via `npx playwright install chromium`.

Schema/seed checks are run against throwaway copies in `/tmp` (never against `data/app.db`).

Full gate before handoff: `npm run lint`, `npm run build`, `npx tsc --noEmit`, `npm test`, `npm run test:e2e`, plus `npm run pipeline:lint`, `npm run pipeline:test`, and (after seed) `npm run dq:views` + `npm run warehouse:build`.

**CI** (`.github/workflows/ci.yml`): same Node lint/tsc/unit/build; Playwright **smoke + mobile-critical** on GHA (full `test:e2e` locally — noted as slower); Python ruff + pytest (parity + Dagster); synthetic `seed:views` → ETL → DQ → dbt build. **Compose:** `docker compose up --build` (see `docs/compose.md`).

---

## 1. Auth flows

| ID | Test | Expected | Status |
|---|---|---|---|
| A1 | Register with valid data | 201, user row created, `ms_token` cookie set, redirected/logged in | PASS (API smoke: 201) |
| A2 | Register duplicate username / email (incl. different case, e.g. `Anton_V`) | 409 CONFLICT, `field` says which; case-insensitive because stored lowercase | PASS (409 for duplicate username, uppercase username, uppercase email with `field: email`, and seeded `Anton_V`) |
| A3 | Register invalid username (`<3`, `>30`, spaces, `<`, unicode), bad email, empty display name | 400 VALIDATION_ERROR | PASS (short username, space in username, bad email, blank display name, missing password, 7/73-byte and 19-emoji passwords → 400; 8 and 72 bytes → 201; malformed/array JSON → 400) |
| A4 | Login with username and with email | 200 + cookie | PASS (username, uppercase username, email → 200; UI login by email PASS) |
| A5 | Login wrong password / unknown user | 401 INVALID_CREDENTIALS, identical message and similar timing for both (no user enumeration) | PASS (both 401 with identical body `Invalid username or password`; timing not measured) |
| A6 | Logout | Cookie cleared (`Max-Age=0`), `me()` returns null; logout is idempotent | PASS (API clears cookie, second logout without cookie → 200; UI logout → `/login`, composer gone) |
| A7 | Session persistence across reload and new tab | Still logged in until `exp` | PASS (E2E reload keeps logged-in header) |
| A8 | Cookie flags on signup/login response | `HttpOnly`, `SameSite=Lax`, `Path=/`, `Max-Age=3600`, `Secure` in production | PASS (login via `next start`: `HttpOnly; SameSite=lax; Path=/; Max-Age=3600; Secure`; logout clears with `Max-Age=0`) |
| A9 | JS cannot read the token | `document.cookie` does not contain `ms_token`; no token in localStorage once REST is wired | PASS (E2E: `document.cookie` has no `ms_token`; Chromium stores the `Secure` cookie over http://127.0.0.1 because it is a trustworthy origin) |
| A10 | Protected routes/pages (`/compose`, write APIs) when logged out | Pages redirect to `/login`; APIs return 401 UNAUTHENTICATED | PASS for APIs (all 7 mutating endpoints → 401 logged out and with an invalid cookie). `/compose` logged out shows a "Log in to write a post" prompt rather than redirecting (acceptable) |
| A11 | Protected APIs with expired/tampered cookie | 401, never 500 | PASS for expired, tampered, garbage, wrong-issuer (`mock-social`), no-`exp`, HS512 and deleted-user tokens (`/api/auth/me` → `{user:null}`, mutations → 401). Malformed percent-encoded cookies (`ms_token=%E0%A4%A`, `%ZZ`, `%`) → logged out, no 500 (BUG-010 FIXED/VERIFIED) |
| A12 | CSRF: state-changing requests from another origin | Blocked by SameSite=Lax for cross-site POST; verify PUT/DELETE like/follow also not triggerable cross-site; consider Origin check | PASS for posts, delete post, comments, like/unlike, follow/unfollow, login, signup (foreign `Origin` → 403). `POST /api/auth/logout` with foreign `Origin` → 403, session kept (BUG-011 FIXED/VERIFIED) |
| A13 | Authorization: delete another user's post | 403 FORBIDDEN; row unchanged | PASS (B deletes A's post → 403, post still 200; owner delete → 200, then 404). No post-edit or comment-edit/delete endpoints exist |
| A14 | Error responses never echo the submitted password | No `password` field in any response or log | PASS (signup 201 body does not contain the plaintext; it does include the new bcrypt hash in `under_the_hood`, which is educational) |

## 2. Password hashing (bcryptjs)

| ID | Test | Expected | Status |
|---|---|---|---|
| H1 | Stored value format | `$2b$10$` + 53 chars, length 60; matches schema CHECK | PASS (`lib/auth.ts`; seed hashes verified) |
| H2 | Unique salts | Same password hashed twice → different hashes | PASS (`hashPassword`); seed: 10 users, 10 distinct salts |
| H3 | Correct / wrong password verify | true / false | PASS |
| H4 | No plaintext stored | `users` has only `password_hash`; plaintext insert rejected by CHECK (length 60) | PASS (schema) |
| H5 | No plaintext or hash logged | grep server logs / console during signup/login | PENDING (routes) |
| H6 | Hash never returned in public shapes | `PublicUser`, posts, profiles, comments exclude `password_hash` and `email` | PASS on review (`toPublic` strips them); debug table gated (BUG-006) |
| H7 | Cost factor | 10 per PLAN | PASS (`BCRYPT_COST = 10`) |
| H8 | Empty password | Rejected by validation (min 8) | PASS (`hashPassword('')` throws `PasswordError`; signup route uses `validatePassword`) |
| H9 | Unicode passwords (emoji, accents, combining chars) | Hash + verify roundtrip works; length measured in UTF-8 **bytes** | PASS (18 emoji = 72 bytes accepted, 19 emoji = 76 bytes rejected) |
| H10 | 72-byte bcrypt truncation | Passwords > 72 bytes must be rejected (API.md says 8–72 bytes), otherwise `"a"*72` and `"a"*72 + "x"` are equivalent | PASS — FIXED/VERIFIED (BUG-002); signup route returns 400 for 73-byte password |
| H11 | Constant-time compare | Uses `bcrypt.compare` (constant-time on digest); malformed stored hash returns false without throwing | PASS (`verifyPassword`) |
| H12 | Very long input (e.g. 1 MB) | Rejected quickly by length validation before hashing (DoS guard) | PENDING |
| H13 | Null bytes / whitespace-only passwords | Handled deterministically; leading/trailing spaces are significant | PENDING |

## 3. JWT (jose, HS256)

| ID | Test | Expected | Status |
|---|---|---|---|
| J1 | Valid token verifies; `sub` → numeric userId | ok | PASS |
| J2 | Tampered payload (change `sub`) | rejected `invalid` | PASS |
| J3 | Tampered signature / wrong secret | rejected | PASS |
| J4 | `alg: none` | rejected | PASS |
| J5 | Algorithm confusion (HS512 with same secret) | rejected (algorithms pinned to `["HS256"]`) | PASS |
| J6 | Expired token (`exp` in past) | `expired` | PASS |
| J7 | Clock skew | jose default tolerance 0; decide acceptable skew and document | PASS (strict) |
| J8 | `nbf` in the future | rejected | PASS |
| J9 | Wrong / missing `iss` | rejected | PASS (issuer is now `mock-media`; old `mock-social` issuer rejected) |
| J10 | Missing `exp` (token signed with real secret, no expiry) | should be rejected | PASS — FIXED/VERIFIED (BUG-001); missing `iat`/`sub` also rejected |
| J11 | Missing `sub` / non-integer / `sub` ≤ 0 / missing `username` | rejected | PASS (missing username verified; sub checks in code) |
| J12 | Malformed token (`"abc"`, 2 segments, empty) | `invalid` / `missing`, never throws | PASS |
| J13 | Secret handling | `JWT_SECRET` from env, ≥ 32 chars, never committed (`.env*` gitignored), never shipped to client bundle | PASS helper; check client bundle at wire-up |
| J14 | Token for deleted user | `verifyJwt` only checks signature; route must re-load user by `sub` and treat missing user as logged out (API.md says it does) | PASS on review (`getViewer` in `app/api/_lib/http.ts` re-loads user by id and returns null if missing) |
| J15 | Logout / revocation | Stateless: copied token valid until `exp` (documented in API.md); confirm acceptable | WATCH |
| J16 | Payload contains no email/password/hash | only sub, username, iss, iat, exp | PASS |
| J17 | Token lifetime | `exp = iat + 3600` | PASS |

## 4. SQLite relational integrity (better-sqlite3)

Reminder: `PRAGMA foreign_keys = ON` is per connection and OFF by default. Verified: a fresh `sqlite3` CLI connection has it OFF and accepts an orphan post (`author_id = 4242`). `lib/db.ts` must enable it on every connection it opens.

| ID | Test | Expected | Status |
|---|---|---|---|
| D1 | `schema.sql` applies cleanly | ok | PASS |
| D2 | `seed.sql` applies cleanly and is re-runnable | ok, 10 users / 24 posts / 28 comments / 55 likes / 28 follows | PASS (current version) |
| D3 | FK: post/comment/like/follow referencing missing user/post | rejected | PASS |
| D4 | ON DELETE CASCADE: delete user | user's posts, comments, likes, follows removed; replies to deleted comments removed | PASS |
| D5 | ON DELETE CASCADE: delete post | its comments and likes removed | PASS (regression test) |
| D6 | Duplicate like / duplicate follow | rejected by composite PK | PASS |
| D7 | Self-follow | rejected by CHECK | PASS |
| D8 | Reply whose parent is on another post | rejected by composite FK | PASS |
| D9 | Comment parented to itself | rejected by CHECK | PASS |
| D10 | Comment parent cycles via UPDATE (A→B→A) | ideally rejected | PASS — FIXED/VERIFIED (BUG-004): trigger `trg_comments_parent_immutable` blocks any parent change |
| D11 | Duplicate username/email | rejected by UNIQUE | PASS |
| D12 | Uppercase username/email | rejected by CHECK | PASS |
| D13 | Whitespace-only post/comment body | rejected | PASS |
| D14 | Orphan records after deletes | `PRAGMA foreign_key_check` empty | PASS |
| D15 | Feed join correctness | logged-in feed = posts by followees ∪ own posts, newest first, tie-break by id; logged-out = global; `like_count`/`comment_count` derived; `liked_by_me` per viewer; no duplicate rows from joins | PASS (`lib/db.ts` `getFeed`, regression test) |
| D16 | Pagination | keyset `cursor` on `(created_at, id)`; `limit` default 20, max 50; no duplicates/skips across pages incl. ties and backdated posts; invalid `limit`/`cursor` → 400 | PASS in `lib/db.ts` + `/api/feed` (malformed cursor → 400). Note: helper maps `limit` -5 → 1 and 0 → 20, route rejects < 1 |
| D17 | Transactions | multi-statement writes roll back on failure | PENDING |
| D18 | `updated_at` triggers | update bumps `updated_at`; no recursive loop | PENDING explicit test |
| D19 | Email format CHECK | reasonable validation | PASS — FIXED/VERIFIED (BUG-003) for reported cases; `isValidEmail` in API is stricter (schema still accepts `.a@b.com`, `a.@b.com`, `a@-b.com`, harmless) |
| D20 | `avatar_url` scheme | only http(s) or relative | PASS (BUG-005 and BUG-008 fixed; `/\\evil.com` → 400 at signup; schema CHECK rejects backslash) |

## 5. SQL injection prevention

| ID | Test | Expected | Status |
|---|---|---|---|
| S1 | All queries use prepared statements with bound parameters (`?`/`@name`); no string concatenation/template interpolation of user input | code review of `lib/db.ts` and routes | PASS on review: all `SQL` statements use `@name` parameters |
| S2 | Login username payloads: `' OR '1'='1`, `admin'--`, `'; DROP TABLE users;--` | 401/400, tables intact | PASS (route level: all payloads → 401; `/api/users/<payload>` → 404) |
| S3 | Signup username/email/display name with quotes, `--`, `;`, `/* */` | rejected by validation or stored literally | PASS (username/email payloads → 400; display name with SQL/HTML payload stored literally, 201) |
| S4 | Post/comment bodies with SQL payloads | stored and returned literally as text | PASS (route level: 201, body returned verbatim) |
| S5 | Search (`q`) with `%`, `_`, `'`, backslash / FTS operators | operators stripped; alphanumerics become bound FTS prefix terms (`MATCH @q`) | PASS (`buildFtsQuery` + `searchUsers`/`searchPosts` in `feed-search-notifications.test.ts`; UI e2e `feed-search-notifications.spec.ts`) |
| S6 | Dynamic `ORDER BY` / sort direction | only from an allow-list; never interpolated from query string | N/A — no client-controlled sort parameter |
| S7 | Pagination params | coerced to integers and clamped | PASS (`limit` 0, -1, abc, 1.5, 99999, `1;DROP TABLE posts`, invalid/`' OR 1=1` cursor → 400) |
| S8 | Route params (`:id`, `:username`) | parsed/validated, bound as parameters | PASS for injection (payloads → 404, no SQL errors). Malformed percent-encoding (`%25`, `%ZZ`, `%E0%A4%A`) on `/api/users/[username]` and subroutes → JSON 404 (BUG-009 FIXED/VERIFIED, root `proxy.ts` present) |
| S9 | Trace output (`?trace=1`) | shows SQL with placeholders or safely rendered bound values; trace rows exclude `password_hash` | PASS (feed/profile trace contains no `$2b$` hashes; profile excludes email; debug table gated) |

## 6. XSS (posts, comments, bios, usernames, display names)

| ID | Test | Expected | Status |
|---|---|---|---|
| X1 | Post body `<script>alert(1)</script>`, `<img src=x onerror=alert(1)>` | rendered as text | PASS (E2E: payload shown as literal text in feed and detail; `window.__xss` undefined; no injected `img`) |
| X2 | Comment / bio / display name with HTML | rendered as text | PASS for comments (E2E, escaped). Bio/display name not separately exercised in UI |
| X3 | No `dangerouslySetInnerHTML` on user content | grep app/ components/ | PASS so far (none found) |
| X4 | `avatar_url` = `javascript:alert(1)` / `data:text/html,...` | not rendered as link/src; allow-list http(s) | PASS at API/schema (rejected, 400); `/\\evil.com` now rejected too (BUG-008 fixed); UI rendering PENDING |
| X5 | Auto-linked URLs in posts | only http/https become links, `rel="noopener noreferrer"` | PENDING |
| X6 | Stored XSS via username | blocked by username charset CHECK | PASS (schema) |
| X7 | Trace panel SQL/rows rendering | escaped | PENDING |

## 7. Core UI flows

| ID | Test | Expected | Status |
|---|---|---|---|
| U1 | Feed loads; logged-in vs logged-out feed | correct posts, newest first | PASS (E2E: `/` → `/feed`, posts render; logged-out header has no logout/composer) |
| U2 | Create post (composer) | appears at top; empty/whitespace/>280 chars rejected with message | PASS (E2E `/compose` → post appears in feed and detail; Post button disabled for empty/whitespace; textarea `maxLength=280`) |
| U3 | Delete own post | removed; comments/likes gone | PASS (UI now has `delete-post` + confirm dialog for the owner; E2E deletes own post from `/post/[id]` → "Post deleted", API 404 afterwards, gone from feed. Another user sees no delete control and gets 403 via API) |
| U4 | Like / unlike | count updates; toggles persist after reload; double-click doesn't double count | PASS (E2E: toggle flips `aria-pressed` and count, persists across reload, unlike persists). Double-click not separately tested |
| U5 | Follow / unfollow | state updates on profile and suggestions; cannot follow self | PASS (E2E follow/unfollow persists across reload; self-follow API → 400; own profile shows no follow button) |
| U6 | Comments incl. threaded replies | appear chronologically, nested correctly | PASS for top-level comments (E2E, persists after reload). Threaded replies work via API (`parent_comment_id`) but the UI has no reply-to-comment control and renders replies flat |
| U7 | Profile page | counts correct; own profile shows no follow button | PASS (E2E: header renders, "This is you", unknown user → not found) |
| U8 | Loading / empty / error states | skeletons or messages; empty feed message; API error shown, no crash | PASS for invalid login, duplicate signup (alert shown, stays on page), missing post/profile |
| U9 | Optimistic UI rollback | like/follow that fails on server reverts and shows error | PENDING |
| U10 | Auth state transitions | login → feed, logout → logged-out view, expired session handled | PASS (signup → `/feed` after ~1.8 s; login stays on page with "Continue to feed"; logout → `/login`, session gone after reload) |
| U11 | Accessibility basics | `html lang`, labeled inputs, buttons have names, keyboard navigation, focus visible | PARTIAL (lang PASS in smoke) |
| U12 | Under the Hood panel | shows hash breakdown / JWT parts / SQL; never shows plaintext password of other users | PASS for SQL traces on like/follow/delete/comment/DM/mute/block/report/search (e2e); signup/login hood covered in auth flows. Public shapes still strip hashes (S9) |
| U13 | DMs (1:1, refresh) | list/open conversation, send message, Under the Hood shows INSERT traces; no realtime required | PASS (unit `dms-moderation.test.ts` + e2e `dms-moderation.spec.ts` + mobile critical) |
| U14 | Block / mute / report | block hides posts + refuses DM/follow; mute filters feed only; report stores `reports` row with SQL trace | PASS (unit + e2e + mobile critical) |
| U15 | Mobile viewport | bottom nav; login → feed tabs → compose → search; alerts + DMs; moderation/report usable | PASS (`playwright` project `mobile-chrome` / `mobile-critical.spec.ts`) |

## 8. Milestone 2 feature matrix (stack tip through DMs)

Coverage for M2 on `main` (foundation→DMs + teaching polish) plus M2.5 view analytics when landed.

| Area | Unit | E2E (desktop) | Mobile |
|---|---|---|---|
| Migrations / seed / reset | `db-migrate.test.ts` | — | — |
| Real SQL traces + session expired + rate limit | `traces-auth-ux.test.ts` | `app-flows.spec.ts` (rate limit skipped when `RATE_LIMIT_DISABLED=1`) | — |
| Feed tabs + load-more | `feed-search-notifications.test.ts` | `feed-search-notifications.spec.ts` | critical: tabs |
| FTS5 search + trending | same | same | critical: search via bottom nav |
| Notifications | same | same | critical: alerts tab + badge |
| Profile edit / follow lists / edit-delete / @/# | `profiles-content.test.ts` | `profiles-content.spec.ts` | — |
| Uploads / repost / quote / bookmark | `media-social.test.ts` | `media-social.spec.ts` | critical: Saved nav present |
| DMs + block/mute/report | `dms-moderation.test.ts` | `dms-moderation.spec.ts` | critical: DMs + moderation/report |
| Schema explorer / lessons / dark mode / shortcuts | `schema-introspect.test.ts` | `teaching-polish.spec.ts` | — |
| View analytics (ingest/ETL/DQ/author UI) | `view-analytics.test.ts` | `view-analytics.spec.ts` | — |
| Warehouse export (DuckDB/Parquet) | `warehouse.test.ts` (legacy TS) + `npm run warehouse:build` (dbt) | — | — |
| Warehouse incremental (idempotent partition + append) | `pipeline/tests/test_warehouse_incremental.py` | — | — |
| Python ETL / DQ / interest + TS parity | `pipeline/tests` (pytest) | — | — |
| Dagster defs (job/graph/schedule) | `pipeline/tests/test_dagster_defs.py` | — | — |
| dbt models / singular reconciliation | `dbt test` via `mm-warehouse` | — | — |
| Engagement insights (DAU/retention/funnel) | `insights.test.ts` | `insights.spec.ts` | — |

**Deferred / out of scope:** link previews; hosting; leaving SQLite; live-service overhaul (websockets/SSE for DMs + notifications) — see `PLAN.md` post-M2 note. Who-viewed lists intentionally omitted (privacy).

## 9. Cross-layer contract alignment

| ID | Check | Status |
|---|---|---|
| C1 | `lib/ui-types.ts` row types vs `db/schema.sql` columns (`author_id`, `body`, `avatar_url`, `parent_comment_id`, nullable bio/avatar) | PASS — aligned, integer ids, ISO-8601 UTC timestamps |
| C2 | `db/API.md` shapes vs `lib/ui-types.ts` | PASS on review (snake_case, same view shapes) |
| C3 | JWT claims in API.md vs `lib/auth.ts` | PASS (HS256, sub string, iss mock-media, 1h) |
| C4 | Stub session vs contract cookie | UI now uses `lib/ui-api.ts` REST client (cookie-based); stub files removed. `lib/ui-api.ts` feed now reads `next_cursor` (matches API) |

---

## Findings / Bug Log

Severity: Critical / High / Medium / Low. Status: Open / Fixed / Won't fix.

### BUG-001 — `verifyJwt` accepts tokens that have no `exp` claim
- **Status: FIXED/VERIFIED**
- **Re-test 6:33 PM ET:** `requiredClaims: ["exp", "iat", "sub"]` at `lib/auth.ts:223`. Correctly signed tokens missing `exp`, `iat` or `sub` → `{ ok: false, reason: "invalid" }`. Regression: `tests/unit/auth.test.ts`.
- **Severity:** Medium (defense in depth; forging still requires `JWT_SECRET`)
- **File:** `lib/auth.ts:145-148` (`jwtVerify` options only set `algorithms` and `issuer`)
- **Repro:** With the real secret, sign `{ username: "x", sub: "1", iss: "mock-media", iat }` with HS256 and no `exp`; call `verifyJwt(token)`.
- **Expected:** rejected as `invalid` (API.md: lifetime is 1 hour).
- **Actual:** `{ ok: true, userId: 1 }` — the token never expires.
- **Fix:** `jwtVerify(token, key, { algorithms: ["HS256"], issuer: JWT_ISSUER, requiredClaims: ["exp", "iat", "sub"] })`.

### BUG-002 — Passwords longer than 72 bytes are silently truncated by bcrypt
- **Status: FIXED/VERIFIED**
- **Re-test 6:33 PM ET:** `hashPassword` throws `PasswordError` outside 8–72 UTF-8 bytes; `verifyPassword` returns false for >72-byte candidates. Signup route returns 400 `Password must be at most 72 bytes`. Regression: `tests/unit/auth.test.ts`.
- **Severity:** Low (becomes Medium if signup/login don't enforce the 72-byte limit API.md promises)
- **File:** `lib/auth.ts:70-72` (`hashPassword`), `lib/auth.ts:83-86` (`verifyPassword`)
- **Repro:** `h = hashPassword("a".repeat(72))`; `verifyPassword("a".repeat(72) + "DIFFERENT", h)`.
- **Expected:** over-long passwords rejected (API.md: "password 8–72 bytes").
- **Actual:** returns `true`; same for 20 emoji (80 bytes) vs first 18 emoji + "xx".
- **Fix:** reject `Buffer.byteLength(password, "utf8") > 72` (and `< 8`) in signup validation and in `hashPassword`; optionally pre-hash with SHA-256 if long passphrases are desired.

### BUG-003 — Email CHECK constraint accepts malformed addresses
- **Status: FIXED/VERIFIED**
- **Re-test 6:33 PM ET:** schema adds `NOT GLOB '*[^a-z0-9._%+@-]*'`, `NOT LIKE '%@%@%'`, `NOT LIKE '%..%'`; `g@x.<script>` and `h k@x .com` now rejected. API `isValidEmail` rejects them too (signup → 400). Regression: `auth.test.ts`, `db-schema.test.ts`.
- **Severity:** Low
- **File:** `db/schema.sql:40` (`CHECK (email LIKE '%_@_%.__%')`)
- **Repro:** insert email `g@x.<script>` or `h k@x .com`.
- **Expected:** rejected as invalid email.
- **Actual:** accepted (LIKE wildcards only check shape; spaces and `<>` allowed).
- **Fix:** validate email format in the API (e.g. `^[^@\s]+@[^@\s]+\.[^@\s]+$`) and/or tighten CHECK, e.g. `email NOT GLOB '*[^a-z0-9._%+-@]*'` plus `email NOT LIKE '%@%@%'`.

### BUG-004 — Comment reply cycles possible via UPDATE
- **Status: FIXED/VERIFIED**
- **Re-test 6:33 PM ET:** trigger `trg_comments_parent_immutable` (`db/schema.sql:158-164`) aborts any change of `parent_comment_id`; 2-node and 3-node cycle attempts rejected, body edits still allowed. Regression: `db-schema.test.ts`.
- **Severity:** Low
- **File:** `db/schema.sql:74-77`
- **Repro:** comment 1 (top-level), comment 2 replies to 1; `UPDATE comments SET parent_comment_id = 2 WHERE id = 1;`
- **Expected:** rejected (cycle), or parent never updated.
- **Actual:** succeeds; 1→2 and 2→1. A UI that nests replies recursively could loop.
- **Fix:** don't allow changing `parent_comment_id` after insert, add a trigger rejecting cycles, or make the UI nesting cycle-safe. Inserts alone cannot create cycles.

### BUG-005 — `avatar_url` accepts dangerous schemes (`javascript:`)
- **Status: FIXED/VERIFIED for reported cases — see BUG-008 for a remaining bypass**
- **Re-test 6:33 PM ET:** schema CHECK and `isValidAvatarUrl` reject `javascript:`, `JAVASCRIPT:`, `data:`, `vbscript:`, `//evil.com/...`. However `/\\evil.com` is still accepted and resolves to `https://evil.com/` in browsers → BUG-008.
- **Severity:** Low (depends on UI rendering)
- **File:** `db/schema.sql:47`
- **Repro:** insert `avatar_url = 'javascript:alert(1)'` → accepted.
- **Expected:** only http(s) or relative URLs if the value is ever rendered as `href`/`src`.
- **Fix:** validate scheme in API (`^https?://` or `^/`), and render with a safe fallback.

### BUG-006 — Educational endpoints expose password hashes / emails (design risk)
- **Status: FIXED/VERIFIED**
- **Re-test 6:33 PM ET:** `GET /api/debug/users-table` returns 404 unless `DEBUG_ENDPOINTS=1` and `NODE_ENV !== "production"` (`debugEndpointsEnabled()`), and the route checks it. Regression: `auth.test.ts`.
- **Severity:** Low (mock app; documented as demo-only)
- **File:** `db/API.md:154-159` (`GET /api/debug/users-table`), `db/API.md:61-67, 78-81` (`under_the_hood` returns salt/hash)
- **Risk:** hashes + emails of all users retrievable if deployed publicly; offline cracking of weak demo passwords.
- **Fix:** gate behind login or env flag (`ENABLE_DEBUG_TABLE=1`), and make sure `?trace=1` output never includes `password_hash`.

### BUG-007 — Stub session trusts an unverified token and a separate `user_id` (stub only)
- **Status: OBSOLETE (pending confirmation)** — `lib/ui-stubs.ts` and `lib/ui-jwt.ts` no longer exist; UI uses cookie-based `lib/ui-api.ts`.
- **Severity:** Low (in-browser stub; localStorage is user-controlled anyway)
- **File:** `lib/ui-stubs.ts:219-225`; decode-only helper `lib/ui-jwt.ts:58`
- **Repro:** log in, then edit localStorage session JSON: keep any unexpired-looking token (signature not checked) and change `user_id` to another user.
- **Expected:** identity comes from a verified token.
- **Actual:** `decodeTokenForDisplay` only checks `exp`; returned id is `s.user_id`, not the token `sub`.
- **Fix:** acceptable for the stub; ensure the REST implementation uses the httpOnly cookie + server `verifyJwt` and removes the localStorage session at wire-up.

### BUG-008 — `avatar_url` allow-list accepts `/\\host`, which browsers treat as an external URL
- **Severity:** Low
- **Status: FIXED/VERIFIED (re-checked Dec 16, ~6:55 PM ET):** `lib/auth.ts:144` rejects any backslash and `db/schema.sql:58-59` adds `instr(avatar_url, char(92)) = 0`. Live: signup with `/\\evil.com` → 400; `javascript:` → 400; `https://example.com/a.png` → 201. Regression test in `tests/unit/api-security.test.ts`.
- **Files:** `lib/auth.ts:139-151` (`isValidAvatarUrl`), `db/schema.sql:51-58` (avatar CHECK), used by `app/api/auth/signup/route.ts:45-58`
- **Repro:** `POST /api/auth/signup` with `"avatar_url": "/\\evil.com"` (a slash followed by a backslash).
- **Expected:** rejected, since the allow-list means site-relative paths only (protocol-relative `//host` is already rejected).
- **Actual:** 201; stored as `/\\evil.com`. Browsers normalize backslashes to slashes, so `new URL('/\\evil.com', 'https://app.example')` resolves to `https://evil.com/`. If rendered as `<img src>` or a link, it loads from / points to an external site (tracking pixel / redirect).
- **Fix:** reject any value containing a backslash in `isValidAvatarUrl` (e.g. `url.includes('\\')`), and add `instr(avatar_url, char(92)) = 0` to the schema CHECK; or parse relative paths with `new URL(url, base)` and require the same origin.

### BUG-009 — Malformed percent-encoding in a `:username` path segment returns 500
- **Severity:** Low
- **Status: FIXED/VERIFIED (re-test Dec 16, ~7:00 PM ET):** root `proxy.ts` is on disk and active in the build (`ƒ Proxy (Middleware)`); the redundant `decodeURIComponent` was removed from the username routes. Live on `next start` (fresh build, throwaway DB): `%25`, `%ZZ`, `%E0%A4%A` on `/api/users/[username]`, `/posts`, `/followers`, `/following` → all **404 JSON** `NOT_FOUND` (12/12); PUT/DELETE `/api/users/%ZZ/follow` → 404; `/api/posts/%ZZ` → 404; `/api/users/anton_v` → 200. No `URIError` in the server log. No difference remains between `%25` and `%ZZ`/`%E0%A4%A`.
- **Files:** `app/api/users/[username]/route.ts:10`, `app/api/users/[username]/posts/route.ts:8`, `app/api/users/[username]/followers/route.ts:8`, `app/api/users/[username]/following/route.ts:8`, `app/api/users/[username]/follow/route.ts:12`
- **Repro:** `GET /api/users/%25`, `GET /api/users/%ZZ`, `GET /api/users/%25/posts`, `GET /api/users/%25/followers`, `GET /api/users/%E0%A4%A/followers`.
- **Expected:** 400 or 404 JSON error (an invalid username cannot match a user).
- **Actual:** 500. Server log: `URIError: URI malformed at decodeURIComponent`. Some return the JSON `INTERNAL` body, others plain-text `Internal Server Error`. Next already decodes route params, so the extra `decodeURIComponent` is redundant and throws on a literal `%`.
- **Fix:** remove the extra `decodeURIComponent`, or wrap it in try/catch and return `apiError("NOT_FOUND", ...)`. Regression test currently fails: `tests/unit/api-security.test.ts` "malformed username path segments return 404, not 500".

### BUG-010 — Malformed percent-encoding in the `ms_token` cookie returns 500
- **Severity:** Low
- **Status: FIXED/VERIFIED (re-test Dec 16, ~7:00 PM ET):** `app/api/_lib/http.ts` wraps the cookie `decodeURIComponent` in try/catch. `Cookie: ms_token=%E0%A4%A`, `%ZZ`, `%` on `/api/auth/me`, `/api/feed`, `/api/users` → 200; `/api/auth/me` → `{user:null}`; `POST /api/posts` with such a cookie → 401.
- **File:** `app/api/_lib/http.ts:127` (`cookieFrom`)
- **Repro:** `curl -H 'Cookie: ms_token=%E0%A4%A' http://127.0.0.1:3101/api/auth/me` (also `/api/feed`, `/api/users`).
- **Expected:** treat the cookie as an invalid token → logged out (`{user:null}` on `me`, 401 on mutations).
- **Actual:** 500 `{"error":{"code":"INTERNAL","message":"Internal server error"}}` (`URIError: URI malformed`). Any cookie with a bad escape breaks every route that reads the session.
- **Fix:** `try { return decodeURIComponent(value) } catch { return value }` (a JWT never needs decoding), or ignore undecodable cookies. Regression test currently fails: "malformed ms_token cookie is treated as logged out, not 500".

### BUG-011 — `POST /api/auth/logout` has no Origin (CSRF) check
- **Severity:** Low
- **Status: FIXED/VERIFIED (re-test Dec 16, ~7:00 PM ET):** logout now calls `checkOrigin`. `POST /api/auth/logout` with `Origin: http://evil.example` → 403 and no clearing `Set-Cookie`; `/api/auth/me` with the same cookie still returns the user. Same-origin logout → 200 with `Max-Age=0`. Regression assertion added to `tests/unit/api-security.test.ts`.
- **File:** `app/api/auth/logout/route.ts:4-7` (no `checkOrigin` call; every other mutating route calls it)
- **Repro:** `POST /api/auth/logout` with `Origin: http://evil.example` → 200 and `Set-Cookie: ms_token=; Max-Age=0`.
- **Expected:** 403 for a foreign Origin, consistent with the other mutating routes.
- **Actual:** 200. Impact is limited to logging the victim out (logout CSRF); SameSite=Lax limits cross-site POSTs from browsers, but the route is inconsistent.
- **Fix:** call `checkOrigin(req)` at the top of the logout handler and return its response when non-null.

### Observations (not bugs) — API/E2E pass
- `GET /api/debug/users-table`: 404 when `DEBUG_ENDPOINTS` is unset (dev on :3000 and `next start`). With `DEBUG_ENDPOINTS=1` under `next dev` → 200, returning columns `id, username, email, password_hash, display_name, created_at` (bcrypt hashes included, as designed for the demo). Under `next start` it stays 404 even with `DEBUG_ENDPOINTS=1`, including when the process env forces `NODE_ENV=development`: the production bundle constant-folds `process.env.NODE_ENV !== "production"` to `false`. So the debug table is only reachable from a dev server.
- Owner delete-post UI exists (confirm dialog); reply-to-comment still API-only (UI renders replies flat, no reply-to-comment control).
- Login success does not redirect; it shows "Continue to feed →".
- DMs are refresh-based (no websocket/SSE); live-service overhaul is post-M2 per `PLAN.md`.
- Teaching pages (`/schema`, `/learn`), dark mode, and keyboard shortcuts live on sibling PR #7 — not on the DMs tip until that stack is reconciled.

### Observations (not bugs)
- Earlier draft of `db/seed.sql` ran `DELETE FROM sqlite_sequence`, which fails on the CLI because the schema has no AUTOINCREMENT tables. Fixed by Database Manager at 6:21 PM ET; current seed applies and re-applies cleanly.
- `PRAGMA foreign_keys` is not persisted in the DB file (verified OFF on a fresh CLI connection). **Verified fixed in `lib/db.ts`:** `getDb()` sets `foreign_keys = ON` on open, re-asserts it on every call, and throws if it cannot be enabled.
- `lib/db.ts` and `app/api/*` routes have landed. Helper-level checks for injection, feed and pagination pass. Route-level auth/authorization coverage is partial (smoke checks only); full API pass still to do.
- `likePost`/`createPost`/`createComment` with a non-existent user id throw a raw `SqliteError` (FK) instead of `DbError`. Not reachable through current routes because `getViewer` re-loads the user, so it would surface as a 500 only in that edge case.

## Run log
- 2026-12-17 ~3:30 AM ET: **Scale benchmarks** (`cursor/scale-benchmarks-18a2` on #28). `bench:views` harness, 5M measured numbers + EXPLAIN in `docs/benchmarks.md`; datasets gitignored. Report `internal/pr-scale-benchmarks.md`. Do not merge without Anton.
- 2026-12-17 ~3:25 AM ET: **Analytics contracts** (`cursor/analytics-contracts-18a2` / #28 on #27). `schema_version: 1`, `analytics_event_dead_letters`, soft rejects + panel counter. Gates in `internal/pr-analytics-contracts.md`. Do not merge without Anton.
- 2026-12-17 ~3:15 AM ET: **Pipeline observability** (`cursor/pipeline-observability-18a2` / #27). Migration `006_pipeline_runs`, writers on Python CLI + Dagster + TS parity scripts, `/insights` Pipeline health panel, unit/e2e coverage. Full gates in store report `internal/pr-pipeline-observability.md`. Do not merge without Anton.
- 2026-12-17 ~2:45 AM ET: **PR C** Compose + CI (`cursor/compose-ci-7b02` on PR B). Added `docker-compose.yml`, `Dockerfile.web` / `Dockerfile.pipeline`, `.github/workflows/ci.yml`, `docs/compose.md`. Local gates + CI status recorded in store report `internal/pr-c-compose-ci.md`.
- 2026-12-16 ~11:05 PM ET: QA + docs catch-up on tip `cursor/m2-dms-moderation-6037`. Added Playwright project `mobile-chrome` (Pixel 5) + `mobile-critical.spec.ts`; FTS injection unit case; port-busy probe without `ss`; PLAN/STATUS/QA Milestone 2 matrix. Gate: lint 0, build 0, `tsc --noEmit` 0, `npm test` **152/152**, `test:e2e` **47 passed / 1 skipped**.
- 2026-12-16 6:22 PM ET: Vitest smoke 3/3 passed; Playwright smoke 2/2 passed (Chromium); `npm run build` passed.
- 2026-12-16 6:33 PM ET: Re-test of BUG-001..006 + `PRAGMA foreign_keys` after Database Manager fixes (project renamed Mock Media, issuer `mock-media`). Added `tests/unit/auth.test.ts` and `tests/unit/db-schema.test.ts`. `npm test`: 3 files, 71/71 passed. `npm run build`: exit 0. New: BUG-008 (Low, `/\\host` avatar bypass).
- 2026-12-16 ~6:58 PM ET: Full local API security/auth/SQLi/cookie pass + Playwright UI E2E. Added `tests/unit/api-security.test.ts` (28 HTTP tests against its own `next start` on :3111 with a throwaway /tmp DB) and `tests/e2e/app-flows.spec.ts` (15 flows). `playwright.config.ts` now uses a throwaway DB in /tmp, port 3100, `reuseExistingServer: false`, 1 worker. `npm run build`: exit 0. `npm test`: 4 files, 97/99 passed, 2 failed — both are real bugs (BUG-009 malformed username encoding → 500, BUG-010 malformed cookie → 500). `npm run test:e2e`: 17/17 passed. Debug users-table: 404 without DEBUG_ENDPOINTS; 200 with DEBUG_ENDPOINTS=1 only under `next dev`; `next start` always 404 (production bundle folds NODE_ENV check). BUG-008 re-checked: FIXED. New: BUG-009, BUG-010, BUG-011 (all Low). `data/app.db` md5 unchanged (2c9a2e73ef07b021adcd027337904b19).
- 2026-12-16 ~7:00 PM ET: Re-test after Database Manager fixes for BUG-009/010/011. Root `proxy.ts` present and included in the build. Fixed `@typescript-eslint/no-explicit-any` in `tests/unit/api-security.test.ts` (typed `ApiBody`); strengthened BUG-009/010 regressions (expect 404 JSON / logged out) and replaced the BUG-011 observation with a 403 + session-kept assertion. Updated E2E for UI changes: comment submit button renamed "Reply" → "Comment", and new owner delete-post UI (E2E now deletes own post through the UI). `npm run build`: exit 0. `npm run lint`: exit 0, no problems. `npm test`: 4 files, 99/99 passed. `npm run test:e2e`: 17/17 passed. BUG-009, BUG-010, BUG-011 FIXED/VERIFIED.
