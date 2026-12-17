# Mock Media — Project Plan (owned by Project Director)

Educational mock media media platform. The point is to make data engineering visible:
password hashing, SQL schemas, relational data (joins, foreign keys), and JWT payloads.

## Stack (locked)
- Next.js (App Router, TypeScript) — frontend + API route handlers in one app
- SQLite via `better-sqlite3`; raw SQL (no ORM) so queries stay visible and teachable
- Passwords: `bcryptjs` (cost 10), salted hashes stored in `users.password_hash`
- Auth: JWT (HS256) signed with `jose`, stored in an httpOnly cookie; secret in `.env.local` (`JWT_SECRET`)
- Tests: Vitest (unit/API) + Playwright (UI flows)
- Working copy: `/workspace/mock-media` (shared box). Repo: https://github.com/SoSimpa/mock-media (private), used by the Grok Build Project "Mock Media". Bots deliver via PRs on branches ui/*, db/*, qa/*. Deployment Engineer later adds Docker + self-host.

## Folder ownership
- `app/` (except `app/api/`), `components/`, styles — UI Engineer
- `db/`, `lib/db.ts`, `lib/auth.ts` (hashing + JWT), `app/api/*` route handlers, root `proxy.ts` — Database Manager
- `tests/`, `QA.md` (bug log) — Bug Tester
- `PLAN.md`, `STATUS.md` — Project Director
Edit outside your area only after messaging the owner.

## Core data model (v1)
users, posts, follows (follower_id, followee_id), likes (user_id, post_id), comments.
Foreign keys ON, timestamps on every table, indexes on FK columns.

## Educational features ("Under the Hood" panel)
- Sign-up shows the plaintext → bcrypt hash (salt, cost) breakdown
- Login shows the decoded JWT header + payload + expiry
- Feed/profile pages can reveal the SQL query that produced them

## Milestone 1 — working skeleton
1. UI Engineer: scaffold Next.js app; pages for sign-up, login, feed, profile, post composer; Under the Hood panel shell.
2. Database Manager: schema + seed data; `lib/db.ts` query helpers; `lib/auth.ts` (hashPassword, verifyPassword, signJwt, verifyJwt); API route contracts in `db/API.md`.
3. Bug Tester: test plan in `QA.md` (auth, hashing, JWT tampering/expiry, FK integrity, SQL injection, XSS); set up Vitest/Playwright once scaffold exists; review schema as soon as it lands.

## Milestone 2 — local beta features (in progress via stacked PRs)
Schema + tooling, real SQL traces, feed/search/notifications, profiles/content, media/social graph extras, **DMs + moderation** (1:1 refresh-based messages; block/mute/report), teaching UI polish, then QA catch-up. No hosting, no leaving SQLite, no realtime in this milestone.
**Future (post-M2):** live-service overhaul (websockets/SSE for DMs and notifications) is explicitly out of scope here.

## Milestone 3 — deployment (Deployment Engineer)
Dockerfile + self-host prep (Deployment Engineer).
