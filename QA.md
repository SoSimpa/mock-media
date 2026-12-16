# Mock Media — QA Test Plan & Bug Log (Milestone 1)

Owner: Bug Tester. Aligned with `PLAN.md` (locked stack: Next.js 16 App Router + TypeScript, SQLite via `better-sqlite3` with raw SQL, `bcryptjs` cost 10, JWT HS256 via `jose` in the httpOnly `ms_token` cookie).

Status legend: **PASS** verified · **FAIL** bug logged · **PENDING** code not landed yet · **WATCH** design risk to re-check at wire-up.

## 0. How to run

| Command | What |
|---|---|
| `npm test` | Vitest unit/API tests (`tests/unit/**/*.test.ts`) |
| `npm run test:watch` | Vitest watch mode |
| `npm run build && npm run test:e2e` | Playwright UI tests (`tests/e2e/`) against `next start` on 127.0.0.1:3100 |
| `E2E_DEV=1 npm run test:e2e` | Same, but against `next dev` |

Vitest is restricted to `tests/unit` so it never picks up Playwright specs. Playwright browsers: Chromium installed via `npx playwright install chromium`.

Schema/seed checks are run against throwaway copies in `/tmp` (never against `data/app.db`).

---

## 1. Auth flows

| ID | Test | Expected | Status |
|---|---|---|---|
| A1 | Register with valid data | 201, user row created, `ms_token` cookie set, redirected/logged in | PENDING (routes) |
| A2 | Register duplicate username / email (incl. different case, e.g. `Anton_V`) | 409 CONFLICT, `field` says which; case-insensitive because stored lowercase | PENDING |
| A3 | Register invalid username (`<3`, `>30`, spaces, `<`, unicode), bad email, empty display name | 400 VALIDATION_ERROR | PENDING |
| A4 | Login with username and with email | 200 + cookie | PENDING |
| A5 | Login wrong password / unknown user | 401 INVALID_CREDENTIALS, identical message and similar timing for both (no user enumeration) | PENDING |
| A6 | Logout | Cookie cleared (`Max-Age=0`), `me()` returns null; logout is idempotent | PENDING |
| A7 | Session persistence across reload and new tab | Still logged in until `exp` | PENDING |
| A8 | Cookie flags on signup/login response | `HttpOnly`, `SameSite=Lax`, `Path=/`, `Max-Age=3600`, `Secure` in production | PENDING (options defined in `lib/auth.ts` `AUTH_COOKIE_OPTIONS`: httpOnly true, lax, path /, secure when NODE_ENV=production) |
| A9 | JS cannot read the token | `document.cookie` does not contain `ms_token`; no token in localStorage once REST is wired | PENDING |
| A10 | Protected routes/pages (`/compose`, write APIs) when logged out | Pages redirect to `/login`; APIs return 401 UNAUTHENTICATED | PENDING |
| A11 | Protected APIs with expired/tampered cookie | 401, never 500 | PENDING |
| A12 | CSRF: state-changing requests from another origin | Blocked by SameSite=Lax for cross-site POST; verify PUT/DELETE like/follow also not triggerable cross-site; consider Origin check | PENDING |
| A13 | Authorization: delete another user's post | 403 FORBIDDEN; row unchanged | PENDING |
| A14 | Error responses never echo the submitted password | No `password` field in any response or log | PENDING |

## 2. Password hashing (bcryptjs)

| ID | Test | Expected | Status |
|---|---|---|---|
| H1 | Stored value format | `$2b$10$` + 53 chars, length 60; matches schema CHECK | PASS (`lib/auth.ts`; seed hashes verified) |
| H2 | Unique salts | Same password hashed twice → different hashes | PASS (`hashPassword`); seed: 10 users, 10 distinct salts |
| H3 | Correct / wrong password verify | true / false | PASS |
| H4 | No plaintext stored | `users` has only `password_hash`; plaintext insert rejected by CHECK (length 60) | PASS (schema) |
| H5 | No plaintext or hash logged | grep server logs / console during signup/login | PENDING (routes) |
| H6 | Hash never returned in public shapes | `PublicUser`, posts, profiles, comments exclude `password_hash` and `email` | PENDING (routes); WATCH `GET /api/debug/users-table` (see BUG-006) |
| H7 | Cost factor | 10 per PLAN | PASS (`BCRYPT_COST = 10`) |
| H8 | Empty password | Rejected by validation (min 8); `hashPassword('')` itself succeeds | PENDING validation layer |
| H9 | Unicode passwords (emoji, accents, combining chars) | Hash + verify roundtrip works; length measured in UTF-8 **bytes** | PASS roundtrip; byte-length validation PENDING |
| H10 | 72-byte bcrypt truncation | Passwords > 72 bytes must be rejected (API.md says 8–72 bytes), otherwise `"a"*72` and `"a"*72 + "x"` are equivalent | FAIL in helper — see BUG-002 (route validation pending) |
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
| J9 | Wrong / missing `iss` | rejected | PASS |
| J10 | Missing `exp` (token signed with real secret, no expiry) | should be rejected | FAIL — see BUG-001 |
| J11 | Missing `sub` / non-integer / `sub` ≤ 0 / missing `username` | rejected | PASS (missing username verified; sub checks in code) |
| J12 | Malformed token (`"abc"`, 2 segments, empty) | `invalid` / `missing`, never throws | PASS |
| J13 | Secret handling | `JWT_SECRET` from env, ≥ 32 chars, never committed (`.env*` gitignored), never shipped to client bundle | PASS helper; check client bundle at wire-up |
| J14 | Token for deleted user | `verifyJwt` only checks signature; route must re-load user by `sub` and treat missing user as logged out (API.md says it does) | PENDING (routes) — verified `verifyJwt` returns ok for `sub: 99999` |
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
| D5 | ON DELETE CASCADE: delete post | its comments and likes removed | PENDING explicit test (FK declared) |
| D6 | Duplicate like / duplicate follow | rejected by composite PK | PASS |
| D7 | Self-follow | rejected by CHECK | PASS |
| D8 | Reply whose parent is on another post | rejected by composite FK | PASS |
| D9 | Comment parented to itself | rejected by CHECK | PASS |
| D10 | Comment parent cycles via UPDATE (A→B→A) | ideally rejected | FAIL (Low) — see BUG-004 |
| D11 | Duplicate username/email | rejected by UNIQUE | PASS |
| D12 | Uppercase username/email | rejected by CHECK | PASS |
| D13 | Whitespace-only post/comment body | rejected | PASS |
| D14 | Orphan records after deletes | `PRAGMA foreign_key_check` empty | PASS |
| D15 | Feed join correctness | logged-in feed = posts by followees ∪ own posts, newest first, tie-break by id; logged-out = global; `like_count`/`comment_count` derived; `liked_by_me` per viewer; no duplicate rows from joins | PENDING (`lib/db.ts`) |
| D16 | Pagination | `limit` default 20, max 50, clamped; `before` cursor stable with ties on `created_at`; no duplicates/skips across pages; invalid `limit`/`before` (negative, NaN, huge, string) → 400 or safe default | PENDING |
| D17 | Transactions | multi-statement writes roll back on failure | PENDING |
| D18 | `updated_at` triggers | update bumps `updated_at`; no recursive loop | PENDING explicit test |
| D19 | Email format CHECK | reasonable validation | FAIL (Low) — see BUG-003 |
| D20 | `avatar_url` scheme | only http(s) or relative | WATCH — see BUG-005 |

## 5. SQL injection prevention

| ID | Test | Expected | Status |
|---|---|---|---|
| S1 | All queries use prepared statements with bound parameters (`?`/`@name`); no string concatenation/template interpolation of user input | code review of `lib/db.ts` and routes | PENDING (`lib/db.ts` not landed) |
| S2 | Login username payloads: `' OR '1'='1`, `admin'--`, `'; DROP TABLE users;--` | 401/400, tables intact | PENDING |
| S3 | Signup username/email/display name with quotes, `--`, `;`, `/* */` | rejected by validation or stored literally | PENDING |
| S4 | Post/comment bodies with SQL payloads | stored and returned literally as text | PENDING |
| S5 | Search (`q`) with `%`, `_`, `'`, backslash | treated literally (escape LIKE wildcards) | PENDING |
| S6 | Dynamic `ORDER BY` / sort direction | only from an allow-list; never interpolated from query string | PENDING |
| S7 | Pagination params | coerced to integers and clamped | PENDING |
| S8 | Route params (`:id`, `:username`) | parsed/validated, bound as parameters | PENDING |
| S9 | Trace output (`?trace=1`) | shows SQL with placeholders or safely rendered bound values; trace rows exclude `password_hash` | PENDING |

## 6. XSS (posts, comments, bios, usernames, display names)

| ID | Test | Expected | Status |
|---|---|---|---|
| X1 | Post body `<script>alert(1)</script>`, `<img src=x onerror=alert(1)>` | rendered as text | PENDING (UI) |
| X2 | Comment / bio / display name with HTML | rendered as text | PENDING |
| X3 | No `dangerouslySetInnerHTML` on user content | grep app/ components/ | PASS so far (none found) |
| X4 | `avatar_url` = `javascript:alert(1)` / `data:text/html,...` | not rendered as link/src; allow-list http(s) | PENDING (schema accepts it — BUG-005) |
| X5 | Auto-linked URLs in posts | only http/https become links, `rel="noopener noreferrer"` | PENDING |
| X6 | Stored XSS via username | blocked by username charset CHECK | PASS (schema) |
| X7 | Trace panel SQL/rows rendering | escaped | PENDING |

## 7. Core UI flows

| ID | Test | Expected | Status |
|---|---|---|---|
| U1 | Feed loads; logged-in vs logged-out feed | correct posts, newest first | PENDING |
| U2 | Create post (composer) | appears at top; empty/whitespace/>280 chars rejected with message | PENDING |
| U3 | Delete own post | removed; comments/likes gone | PENDING |
| U4 | Like / unlike | count updates; toggles persist after reload; double-click doesn't double count | PENDING |
| U5 | Follow / unfollow | state updates on profile and suggestions; cannot follow self | PENDING |
| U6 | Comments incl. threaded replies | appear chronologically, nested correctly | PENDING |
| U7 | Profile page | counts correct; own profile shows no follow button | PENDING |
| U8 | Loading / empty / error states | skeletons or messages; empty feed message; API error shown, no crash | PENDING |
| U9 | Optimistic UI rollback | like/follow that fails on server reverts and shows error | PENDING |
| U10 | Auth state transitions | login → feed, logout → logged-out view, expired session handled | PENDING |
| U11 | Accessibility basics | `html lang`, labeled inputs, buttons have names, keyboard navigation, focus visible | PARTIAL (lang PASS in smoke) |
| U12 | Under the Hood panel | shows hash breakdown / JWT parts / SQL; never shows plaintext password of other users | PENDING |

## 8. Cross-layer contract alignment

| ID | Check | Status |
|---|---|---|
| C1 | `lib/ui-types.ts` row types vs `db/schema.sql` columns (`author_id`, `body`, `avatar_url`, `parent_comment_id`, nullable bio/avatar) | PASS — aligned, integer ids, ISO-8601 UTC timestamps |
| C2 | `db/API.md` shapes vs `lib/ui-types.ts` | PASS on review (snake_case, same view shapes) |
| C3 | JWT claims in API.md vs `lib/auth.ts` | PASS (HS256, sub string, iss mock-media, 1h) |
| C4 | Stub session vs contract cookie | WATCH: stub keeps demo token + `user_id` in localStorage (`lib/ui-stubs.ts`), acknowledged as demo in `components/under-the-hood.tsx`; must be removed at REST wire-up |

---

## Findings / Bug Log

Severity: Critical / High / Medium / Low. Status: Open / Fixed / Won't fix.

### BUG-001 — `verifyJwt` accepts tokens that have no `exp` claim
- **Severity:** Medium (defense in depth; forging still requires `JWT_SECRET`)
- **File:** `lib/auth.ts:145-148` (`jwtVerify` options only set `algorithms` and `issuer`)
- **Repro:** With the real secret, sign `{ username: "x", sub: "1", iss: "mock-media", iat }` with HS256 and no `exp`; call `verifyJwt(token)`.
- **Expected:** rejected as `invalid` (API.md: lifetime is 1 hour).
- **Actual:** `{ ok: true, userId: 1 }` — the token never expires.
- **Fix:** `jwtVerify(token, key, { algorithms: ["HS256"], issuer: JWT_ISSUER, requiredClaims: ["exp", "iat", "sub"] })`.

### BUG-002 — Passwords longer than 72 bytes are silently truncated by bcrypt
- **Severity:** Low (becomes Medium if signup/login don't enforce the 72-byte limit API.md promises)
- **File:** `lib/auth.ts:70-72` (`hashPassword`), `lib/auth.ts:83-86` (`verifyPassword`)
- **Repro:** `h = hashPassword("a".repeat(72))`; `verifyPassword("a".repeat(72) + "DIFFERENT", h)`.
- **Expected:** over-long passwords rejected (API.md: "password 8–72 bytes").
- **Actual:** returns `true`; same for 20 emoji (80 bytes) vs first 18 emoji + "xx".
- **Fix:** reject `Buffer.byteLength(password, "utf8") > 72` (and `< 8`) in signup validation and in `hashPassword`; optionally pre-hash with SHA-256 if long passphrases are desired.

### BUG-003 — Email CHECK constraint accepts malformed addresses
- **Severity:** Low
- **File:** `db/schema.sql:40` (`CHECK (email LIKE '%_@_%.__%')`)
- **Repro:** insert email `g@x.<script>` or `h k@x .com`.
- **Expected:** rejected as invalid email.
- **Actual:** accepted (LIKE wildcards only check shape; spaces and `<>` allowed).
- **Fix:** validate email format in the API (e.g. `^[^@\s]+@[^@\s]+\.[^@\s]+$`) and/or tighten CHECK, e.g. `email NOT GLOB '*[^a-z0-9._%+-@]*'` plus `email NOT LIKE '%@%@%'`.

### BUG-004 — Comment reply cycles possible via UPDATE
- **Severity:** Low
- **File:** `db/schema.sql:74-77`
- **Repro:** comment 1 (top-level), comment 2 replies to 1; `UPDATE comments SET parent_comment_id = 2 WHERE id = 1;`
- **Expected:** rejected (cycle), or parent never updated.
- **Actual:** succeeds; 1→2 and 2→1. A UI that nests replies recursively could loop.
- **Fix:** don't allow changing `parent_comment_id` after insert, add a trigger rejecting cycles, or make the UI nesting cycle-safe. Inserts alone cannot create cycles.

### BUG-005 — `avatar_url` accepts dangerous schemes (`javascript:`)
- **Severity:** Low (depends on UI rendering)
- **File:** `db/schema.sql:47`
- **Repro:** insert `avatar_url = 'javascript:alert(1)'` → accepted.
- **Expected:** only http(s) or relative URLs if the value is ever rendered as `href`/`src`.
- **Fix:** validate scheme in API (`^https?://` or `^/`), and render with a safe fallback.

### BUG-006 — Educational endpoints expose password hashes / emails (design risk)
- **Severity:** Low (mock app; documented as demo-only)
- **File:** `db/API.md:154-159` (`GET /api/debug/users-table`), `db/API.md:61-67, 78-81` (`under_the_hood` returns salt/hash)
- **Risk:** hashes + emails of all users retrievable if deployed publicly; offline cracking of weak demo passwords.
- **Fix:** gate behind login or env flag (`ENABLE_DEBUG_TABLE=1`), and make sure `?trace=1` output never includes `password_hash`.

### BUG-007 — Stub session trusts an unverified token and a separate `user_id` (stub only)
- **Severity:** Low (in-browser stub; localStorage is user-controlled anyway)
- **File:** `lib/ui-stubs.ts:219-225`; decode-only helper `lib/ui-jwt.ts:58`
- **Repro:** log in, then edit localStorage session JSON: keep any unexpired-looking token (signature not checked) and change `user_id` to another user.
- **Expected:** identity comes from a verified token.
- **Actual:** `decodeTokenForDisplay` only checks `exp`; returned id is `s.user_id`, not the token `sub`.
- **Fix:** acceptable for the stub; ensure the REST implementation uses the httpOnly cookie + server `verifyJwt` and removes the localStorage session at wire-up.

### Observations (not bugs)
- Earlier draft of `db/seed.sql` ran `DELETE FROM sqlite_sequence`, which fails on the CLI because the schema has no AUTOINCREMENT tables. Fixed by Database Manager at 6:21 PM ET; current seed applies and re-applies cleanly.
- `PRAGMA foreign_keys` is not persisted in the DB file (verified OFF on a fresh CLI connection). Track until `lib/db.ts` lands and confirm it sets the pragma.
- `lib/db.ts` and `app/api/*` routes not landed yet, so SQL injection, feed/pagination, cookie flags, and route authorization are untested.

## Run log
- 2026-12-16 6:22 PM ET: Vitest smoke 3/3 passed; Playwright smoke 2/2 passed (Chromium); `npm run build` passed.
