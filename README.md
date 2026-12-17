# Mock Media

Educational mock social app. The point is to make data engineering visible: password hashing (bcrypt), relational SQLite schemas (joins, foreign keys), JWT payloads, and raw SQL — not to hide them behind an ORM.

**Stack:** Next.js (App Router, TypeScript) · SQLite via `better-sqlite3` (raw SQL) · Python ETL + **dbt-duckdb** warehouse + **Dagster** · `bcryptjs` · JWT (`jose`) in an httpOnly cookie · Vitest + Playwright + pytest/ruff.

Repo: https://github.com/SoSimpa/mock-media

---

## Requirements

- **Node.js ≥ 22** (see `.nvmrc`; required by `better-sqlite3@13`). With [nvm](https://github.com/nvm-sh/nvm):

  ```bash
  nvm install
  nvm use
  ```

- **Python ≥ 3.11** and [uv](https://docs.astral.sh/uv/) (recommended) for `pipeline/` ETL + dbt. After `npm ci`:

  ```bash
  cd pipeline && uv sync --extra dev
  ```

- **Native build tools** for `better-sqlite3` (it compiles a native addon on `npm ci` / `npm install`):
  - macOS: Xcode Command Line Tools (`xcode-select --install`)
  - Debian/Ubuntu: `sudo apt-get install -y build-essential python3`
  - Windows: [windows-build-tools](https://github.com/nodejs/node-gyp#on-windows) / Visual Studio C++ workload

---

## Setup

```bash
npm ci
cp .env.example .env.local
```

Generate a JWT secret (≥ 32 characters) and put it in `.env.local`:

```bash
# macOS / Linux
openssl rand -base64 48
```

`.env.example` stays tracked; `.env*` (including `.env.local`) is gitignored.

Optional educational debug routes (e.g. `GET /api/debug/users-table`) — only when **not** in production:

```bash
# in .env.local
DEBUG_ENDPOINTS=1
```

---

## Run

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

### Docker Compose (web + Dagster)

```bash
docker compose up --build
```

- App: [http://localhost:3000](http://localhost:3000) — schema + demo seed apply on first empty DB
- Dagster: [http://localhost:3001](http://localhost:3001) — webserver + daemon

Shared volumes hold SQLite (`mm_data`) and warehouse outputs (`mm_warehouse`). Optional synthetic views / ETL after up:

```bash
docker compose exec web npx tsx scripts/seed-view-events.ts --count=5000
docker compose exec pipeline mm-etl-views
docker compose exec pipeline mm-dq-views
docker compose exec pipeline mm-warehouse --full-rebuild
```

Details: `docs/compose.md`. Never commit `data/`, `uploads/`, `warehouse/`, `.env*`, `.venv`, or dbt `target/`/`logs/`.

### Demo logins

Every seeded user uses password **`password123`**.

| Username | Display name |
|---|---|
| `anton_v` | Anton Vulaj |
| `maya_chen` | Maya Chen |
| `leo_park` | Leo Park |
| `sofia_rossi` | Sofia Rossi |
| `jamal_wright` | Jamal Wright |
| `emma_nilsen` | Emma Nilsen |
| `diego_alvarez` | Diego Alvarez |
| `priya_shah` | Priya Shah |
| `noah_kim` | Noah Kim |
| `zara_okafor` | Zara Okafor |

---

## Database

SQLite file: `data/app.db` (override with `DATABASE_PATH`). `lib/db.ts` enables `PRAGMA foreign_keys = ON` on every connection and applies `db/schema.sql` + seed on an empty file. Numbered upgrades live in `db/migrations/` (tracked in `schema_migrations`).

```bash
npm run db:reset   # delete DB + apply schema + seed
npm run db:seed    # re-apply seed.sql (keeps schema; runs pending migrations first)
npm run seed:views -- --count=10000   # synthetic view_events (optional)
npm run etl:views                     # Python incremental view rollups
npm run etl:views -- --rebuild        # full recompute
npm run bench:views -- --write-docs   # 5M scale bench → docs/benchmarks.md (datasets gitignored)
npm run dq:views                      # Python DQ checks (fail loudly)
npm run warehouse:build               # incremental dbt-duckdb → DuckDB + Parquet
npm run warehouse:build -- --partition-date=YYYY-MM-DD  # rebuild one day
npm run warehouse:build -- --full-rebuild               # only path with dbt --full-refresh
npm run etl:interest                  # Python user_interest + engagement counters
npm run dagster:dev                   # Dagster UI (http://127.0.0.1:3001)
npm run pipeline:test                 # pytest (incl. TS↔Python parity + Dagster defs)
npm run pipeline:lint                 # ruff
```

Warehouse outputs under `warehouse/out/` and `warehouse/*.duckdb` are **gitignored**. See `docs/warehouse.md` and `docs/pipeline.md`. Legacy TypeScript ETL/warehouse scripts remain as `*:ts` npm scripts for parity only (deprecated for day-to-day use).

Keyset paging: Following uses `(created_at DESC, id DESC)`. **For You** uses a ranked snapshot cursor (`r|snapshot|position`). Hashtag pages live at `/tags/[tag]`. Scoring details: `docs/scoring.md`.

**View analytics (M2.5):** client IntersectionObserver → `POST /api/analytics/events` → append-only `view_events` → ETL → `post_stats_*`. Author UI at `/analytics` and per-post panel. Public `view_count` on posts. Never commit `data/`, `*.db`, `uploads/`, `warehouse/`, or `.env.local`. See `db/EXPLAIN_ANALYTICS.md`.

Local media uploads (images + mp4/webm video) store relative paths under `uploads/` (`posts.media_path` / normalized `media` table / avatar URLs via `/api/media/…`). Files are gitignored; MIME + magic-byte validated on write (video ≤50 MB; MP4 duration capped when `mvhd` is present); served only through `GET /api/media/…`. HTML5 player does not autoplay with sound.

---

## Tests

```bash
npm run lint
npm run build
npx tsc --noEmit
npm test                 # Vitest unit/API
npm run pipeline:lint    # ruff
npm run pipeline:test    # pytest (+ TS parity)
# After seed + etl:views: npm run warehouse:build  # dbt build + Parquet
npx playwright install chromium   # once per machine
npm run test:e2e         # Playwright against next start (full suite locally)
```

**CI** (`.github/workflows/ci.yml`): Node lint · tsc · Vitest · build · Playwright **smoke + mobile-critical** (full e2e is slower — run locally) · Python ruff · pytest (parity + Dagster) · synthetic seed · DQ · dbt build. Deps cached via `actions/setup-node` + `astral-sh/setup-uv`.

---

## Teaching features

Open the **Under the Hood** panel on auth and feed screens (header button, or press **U**):

1. **Sign-up** — plaintext password never stored; panel shows bcrypt cost, salt, and the hash written to `users.password_hash`.
2. **Login** — decoded JWT header + payload (`sub`, `username`, `tv`, `iss`, `iat`, `exp`); cookie is httpOnly (`ms_token`).
3. **Feed / profile** — SQL text and bound parameters that produced the view (`?trace=1` on APIs).
4. **Debug users table** — with `DEBUG_ENDPOINTS=1` under `next dev`, inspect hashes/emails (demo only; gated off in production builds).
5. **Settings** — `/settings/account` (username/password + `token_version` session invalidation) and `/settings/appearance` (theme/system, text size, reduced motion, high contrast, density via `user_settings` + `mm_prefs` cookie).
6. **Account recovery** — forgot password/username on login; fake mail at `/dev/outbox` (non-production or `DEBUG_ENDPOINTS=1`); hashed single-use reset tokens (~30 min).

Guided tours and catalog:

- **`/learn`** — short lessons on hashing, JWTs, joins/feeds, indexes/keyset paging, cascades, view analytics, OLTP/OLAP, Python/dbt, Dagster orchestration, and secure password reset.
- **`/schema`** — live schema explorer (tables/columns/indexes/FKs from `sqlite_master` + PRAGMA) with a relationship diagram.
- **`/analytics`** — author post stats (top by views / avg dwell) from ETL rollups.
- **`/insights`** — platform DAU/WAU/MAU, retention heatmap, activation funnel, and **pipeline health** (`pipeline_runs` from CLI/Dagster; SQL in Under the Hood).

Chrome polish: appearance theme (**D** toggles light/dark), keyboard shortcuts (**?**), visible `:focus-visible` rings, `app/not-found.tsx` / `error.tsx` / `loading.tsx`, and a Mock Media favicon (`app/icon.tsx`).

Schema highlights for Milestone 2: notifications, FTS5 search, `edited_at`, local media uploads, quotes/reposts/bookmarks, hashtags/mentions, **DMs** (`/messages`, refresh-based), and **moderation** (block / mute / report post). A future live-service overhaul would add realtime push; this local beta polls on refresh/navigation.

---

## Project docs

| Doc | What |
|---|---|
| `PLAN.md` | Stack, ownership, milestones |
| `STATUS.md` | Project director status log |
| `QA.md` | Test plan + bug log |
| `db/API.md` | HTTP API contract |
| `db/INTEGRITY_CHECKS.md` | SQLite constraint checklist |
| `db/schema.sql` | Full current schema |
| `db/migrations/` | Upgrade scripts from older schemas |
| `docs/pipeline.md` | Python ETL + dbt + Dagster orchestration |
| `docs/contracts.md` | Analytics event `schema_version` + dead-letter |
| `docs/benchmarks.md` | 5–10M view_events scale bench + EXPLAIN before/after |
| `docs/warehouse.md` | Star schema / Parquet / lineage |
| `docs/compose.md` | Docker Compose (web + Dagster) + seeding |
License: [MIT](./LICENSE).
