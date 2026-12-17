# Mock Media — Project Plan (owned by Project Director)

Educational mock media media platform. The point is to make data engineering visible:
password hashing, SQL schemas, relational data (joins, foreign keys), and JWT payloads.

## Stack (locked)
- Next.js (App Router, TypeScript) — frontend + API route handlers in one app
- SQLite via `better-sqlite3`; raw SQL (no ORM) so queries stay visible and teachable
- Passwords: `bcryptjs` (cost 10), salted hashes stored in `users.password_hash`
- Auth: JWT (HS256) signed with `jose`, stored in an httpOnly cookie; secret in `.env.local` (`JWT_SECRET`)
- Tests: Vitest (unit/API) + Playwright (UI flows)
- Working copy: `/workspace/mock-media` (shared box). Repo: https://github.com/SoSimpa/mock-media (private), used by the Grok Build Project "Mock Media". Bots deliver via PRs on branches ui/*, db/*, qa/*. **Docker Compose + GitHub Actions** land in pipeline PR C (`docker-compose.yml`, `.github/workflows/ci.yml`); Milestone 3 still covers broader self-host polish.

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

## Milestone 2 — local beta features (stacked PRs; Anton merges)

Shipped on the main feature stack (tip `cursor/m2-dms-moderation-6037` / PR #12, bases down through foundation PR #5):

1. **Foundation** — migrations, `db:reset`/`db:seed`, `.nvmrc`, LICENSE, README
2. **Traces + auth UX** — real SQL traces, session-expired banner, login/signup rate limits, safe users-table gate
3. **Feed + search + notifications** — Following/For you + keyset load-more, FTS5 search + trending, notifications inbox
4. **Profiles + content** — edit profile, follower lists, edit/delete posts/comments + edited label, @/# links
5. **Media + social** — local disk uploads, reposts/quotes/bookmarks
6. **DMs + moderation** — 1:1 refresh-based messages; block/mute/report

Also in flight (sibling of traces, base foundation): **teaching + polish** (schema explorer, lessons, dark mode, shortcuts, not-found/error/loading, favicon) — PR #7.

**QA catch-up** — Vitest + Playwright (desktop Chromium + mobile Pixel 5 critical flows); keep lint/build/tsc/test/e2e green; PLAN/STATUS/QA stay current.

Out of scope this milestone: hosting, leaving SQLite, realtime push.

### Milestone 2.5 — post view analytics (local data pipeline)
Append-only `view_events` (IntersectionObserver ingest, idempotent `event_id`), incremental `etl:views` watermark → `post_stats_daily` / `post_stats_lifetime`, author analytics UI + public `view_count`, DQ + synthetic seed, `/learn` lesson on raw vs rollups. No SSE/websockets; keep SQLite.

**Warehouse export:** `npm run warehouse:build` → **dbt-duckdb** star schema (`dim_*` / `fact_*`) + Parquet under gitignored `warehouse/out/`; see `docs/warehouse.md` and `docs/pipeline.md`. Python ports of `etl:views` / `dq:views` / `etl:interest` live in `pipeline/` (TS kept as `*:ts` for parity).

**Pipeline stack (post-M2.5 — A/B/C on main; post-C stacked PRs — do not merge without Anton):**
- **PR A** — Python package + dbt-duckdb + Parquet + parity tests + docs — **merged** (#23)
- **PR B** — Dagster orchestration (assets, schedule, UI) — **merged** (#24)
- **PR C** — docker-compose + CI gates — **merged** (#25)
- **Observability** — `pipeline_runs` + Pipeline health on `/insights` (#27)
- **Contracts** — versioned `/api/analytics/events` schema + dead-letter (#28; stacked on #27)
- **Benchmarks** — 5–10M events, EXPLAIN, `docs/benchmarks.md` (this work; stacked on #28)

**Engagement insights:** `/insights` DAU/WAU/MAU, retention, funnels, **pipeline health**.

**Future (post-M2) — live-service overhaul:** websockets/SSE (or similar) for DMs and notifications so clients do not rely on refresh/navigation. Explicitly deferred; local beta stays request/response + refresh.

## Milestone 3 — deployment (Deployment Engineer)
Compose + CI already in PR C (`docs/compose.md`). Broader self-host / prod hardening remains Deployment Engineer.
