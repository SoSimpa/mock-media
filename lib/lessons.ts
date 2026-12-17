/**
 * Guided lessons that link teaching concepts into live app surfaces.
 * Pure data — safe to import from client or server components.
 */

export interface Lesson {
  slug: string;
  title: string;
  summary: string;
  /** Short teaching body (paragraphs). */
  paragraphs: string[];
  /** Concrete steps the learner can take in the running app. */
  tryIt: { label: string; href: string; note?: string }[];
  /** Related schema tables (for cross-links to /schema). */
  tables: string[];
}

export const LESSONS: Lesson[] = [
  {
    slug: "hashing",
    title: "Password hashing with bcrypt",
    summary: "Plaintext passwords never hit the database — only a salted bcrypt hash does.",
    paragraphs: [
      "When you sign up, Mock Media runs bcryptjs at cost 10 on the server. The stored value looks like $2b$10$… and is always 60 characters. The salt is random per user, so two people with the same password get different hashes.",
      "Open Under the Hood on the signup page to watch the version, cost, salt, and checksum light up as you type. The users table (debug endpoint in local only) shows stored hashes — never plaintext.",
    ],
    tryIt: [
      { label: "Sign up and watch the hash", href: "/signup", note: "Open Under the Hood (or press U) while typing a password." },
      { label: "Browse the schema: users.password_hash", href: "/schema#users" },
    ],
    tables: ["users"],
  },
  {
    slug: "jwts",
    title: "JWTs in an httpOnly cookie",
    summary: "After login, identity rides in a signed JWT — readable in Under the Hood, not by page JavaScript.",
    paragraphs: [
      "Login verifies the bcrypt hash, then signs an HS256 JWT with jose. Claims include sub (user id), username, iss (mock-media), iat, and exp (one hour). The token is stored in the ms_token cookie with HttpOnly and SameSite=Lax.",
      "Because the cookie is HttpOnly, document.cookie never sees it. The Under the Hood panel asks the server (GET /api/auth/inspect) to decode the header and payload for teaching — the signature still has to verify.",
    ],
    tryIt: [
      { label: "Log in as a demo user", href: "/login", note: "Demo password is password123. Then open Under the Hood." },
      { label: "Feed while signed in", href: "/feed" },
    ],
    tables: ["users"],
  },
  {
    slug: "joins-feeds",
    title: "Joins that build the feed",
    summary: "The home feed is a JOIN across posts, users, follows, likes, and comments — not a denormalized blob.",
    paragraphs: [
      "Logged-in feed SQL selects posts where the author is you or someone you follow, then JOINs users for the author profile. Like and comment counts are correlated subqueries so they cannot drift from the junction tables.",
      "liked_by_me is an EXISTS check scoped to the viewer id bound as a parameter. Open Under the Hood on /feed to read the exact SQL and bound params that produced the page.",
    ],
    tryIt: [
      { label: "Open the feed and Under the Hood", href: "/feed", note: "Log in first to see the following-based feed query." },
      { label: "Inspect follows + likes tables", href: "/schema#follows" },
    ],
    tables: ["posts", "users", "follows", "likes", "comments"],
  },
  {
    slug: "indexes-keyset",
    title: "Indexes and keyset paging",
    summary: "Feeds page with (created_at, id) keyset cursors — backed by composite indexes, not OFFSET.",
    paragraphs: [
      "OFFSET/LIMIT paging gets slower and can skip or duplicate rows when new posts arrive. Mock Media encodes the last row’s (created_at, id) as a base64url cursor and continues with WHERE (created_at, id) < (?, ?).",
      "Indexes like idx_posts_created and idx_posts_author_created exist so that ORDER BY created_at DESC, id DESC can seek efficiently. The schema explorer lists every index from PRAGMA index_list.",
    ],
    tryIt: [
      { label: "See feed indexes on posts", href: "/schema#posts" },
      { label: "Scroll the live feed", href: "/feed", note: "Load-more UI lands in a later PR; the API already speaks next_cursor." },
    ],
    tables: ["posts", "notifications", "messages"],
  },
  {
    slug: "cascades",
    title: "Foreign keys and ON DELETE CASCADE",
    summary: "Deleting a user or post cleans up dependents because SQLite FKs are ON and cascades are declared.",
    paragraphs: [
      "SQLite leaves foreign_keys OFF by default per connection. lib/db.ts turns PRAGMA foreign_keys = ON on every access. Schema declarations use ON DELETE CASCADE (or SET NULL for quote_of_post_id) so orphans cannot linger.",
      "Delete a post and its likes and comments go with it. Delete a user and their posts, follows, and notifications cascade. The relationship diagram on the schema page is built from PRAGMA foreign_key_list.",
    ],
    tryIt: [
      { label: "Relationship diagram", href: "/schema#diagram" },
      { label: "Create then delete your own post", href: "/compose", note: "Confirm delete on the post detail page and re-check related tables conceptually." },
    ],
    tables: ["posts", "comments", "likes", "follows", "users"],
  },
  {
    slug: "view-analytics",
    title: "Raw events, rollups, and watermarks",
    summary: "Views land in append-only view_events; ETL with a watermark builds daily and lifetime aggregates authors can read.",
    paragraphs: [
      "The client counts a view when a post is ≥50% visible for one second, then tracks dwell while it stays visible and the tab is focused (capped at five minutes). Batches POST to /api/analytics/events with schema_version: 1 and a client event_id so retries are idempotent (INSERT OR IGNORE). Contract failures soft-reject into analytics_event_dead_letters; sendBeacon covers pagehide.",
      "Raw rows stay in view_events. npm run etl:views (Python pipeline; TS kept as etl:views:ts) reads a watermark on (ingested_at, event_id), recomputes dirty (post_id, day) keys into post_stats_daily and post_stats_lifetime, then advances the watermark. Re-running the same window is a no-op; --rebuild clears rollups and recomputes from scratch. Authors see aggregates only — never a who-viewed list. Public surfaces may show a cheap view_count from the lifetime rollup.",
    ],
    tryIt: [
      { label: "Open a post and wait ~1s", href: "/feed", note: "IntersectionObserver fires; check Network for /api/analytics/events." },
      { label: "Author analytics dashboard", href: "/analytics", note: "After npm run etl:views, top-by-views / avg dwell appear." },
      { label: "Schema: view_events", href: "/schema#view_events" },
    ],
    tables: [
      "view_events",
      "post_stats_daily",
      "post_stats_lifetime",
      "etl_watermarks",
      "analytics_event_dead_letters",
    ],
  },
  {
    slug: "oltp-olap-star",
    title: "OLTP vs OLAP and the star schema",
    summary: "SQLite serves the app (OLTP). dbt-duckdb builds a DuckDB/Parquet star schema for analytics (OLAP).",
    paragraphs: [
      "OLTP databases optimize for correct, concurrent writes of individual rows — posts, likes, view_events. Star schemas flip the shape: dimensions (user, post, date, surface) surround fact tables (views, engagement, posts) so analytic GROUP BYs stay readable and fast.",
      "npm run warehouse:build runs dbt against an attached SQLite source (staging → dims → facts), then exports Parquet under warehouse/out/ (gitignored). Surrogate keys join facts to dims; natural keys and singular tests reconcile back to SQLite. Incremental models keep reloads idempotent. See docs/warehouse.md and the lineage image docs/img/dbt-lineage.png. Dagster materializes this path as software-defined assets — see the orchestration lesson.",
    ],
    tryIt: [
      { label: "Read the warehouse docs", href: "/learn/oltp-olap-star", note: "Then run npm run warehouse:build locally and open docs/warehouse.md." },
      { label: "Orchestration lesson", href: "/learn/orchestration" },
      { label: "View analytics lesson", href: "/learn/view-analytics" },
      { label: "Schema explorer", href: "/schema" },
    ],
    tables: ["users", "posts", "view_events", "likes", "follows"],
  },
  {
    slug: "python-dbt-pipeline",
    title: "Python ETL and dbt",
    summary: "Rollups and the warehouse ship as a Python package + dbt project; npm scripts are thin wrappers.",
    paragraphs: [
      "view_events still land in SQLite from the Next.js API. npm run etl:views / dq:views / etl:interest call the pipeline/ Python package (same tables and watermark semantics as the older TypeScript libs). Parity tests compare TS vs Python on synthetic data.",
      "npm run warehouse:build runs dbt-duckdb models with tests (unique, not_null, relationships, accepted_values) and exposures for /analytics and /insights. Dagster wraps the same steps as an asset graph — continue to the orchestration lesson.",
    ],
    tryIt: [
      { label: "Pipeline docs", href: "/learn/python-dbt-pipeline", note: "Also read docs/pipeline.md in the repo." },
      { label: "Orchestration lesson", href: "/learn/orchestration" },
      { label: "Author analytics after ETL", href: "/analytics" },
      { label: "OLTP vs OLAP lesson", href: "/learn/oltp-olap-star" },
    ],
    tables: ["view_events", "post_stats_daily", "post_stats_lifetime", "user_interest", "etl_watermarks"],
  },
  {
    slug: "orchestration",
    title: "Orchestration with Dagster assets",
    summary: "Software-defined assets turn ETL → DQ → dbt → interest → Parquet into a daily partitioned graph you can backfill and schedule.",
    paragraphs: [
      "Without an orchestrator you run scripts by hand and hope order stays correct. Dagster models each step as an asset (or asset check) with explicit dependencies: views_etl, blocking views_dq, dagster-dbt models, interest_etl, then parquet_export. Daily partitions support backfills; a 06:00 America/Detroit schedule and retry policies cover the happy path; a cheap views_lag_sensor can fire when raw events outrun the watermark.",
      "Run npm run dagster:dev and open http://127.0.0.1:3001 to inspect the asset graph and materialize mock_media_daily. Freshness policies (~36h) flag stale exports in the UI. Or bring up the full stack with docker compose up --build (web :3000, Dagster :3001) — see docs/compose.md and docs/pipeline.md. CI runs the same Node + Python/dbt gates on every PR.",
      "Each CLI step and Dagster asset writes a row to pipeline_runs (run id, job/asset, start/end, duration, rows in/out, freshness watermark, status, error). Open /insights → Pipeline health to see the latest runs without leaving the app.",
    ],
    tryIt: [
      {
        label: "Pipeline docs (Dagster)",
        href: "/learn/orchestration",
        note: "Locally: npm run dagster:dev, or docker compose up --build.",
      },
      { label: "Pipeline health on /insights", href: "/insights", note: "After npm run etl:views (or a Dagster materialize)." },
      { label: "Python + dbt lesson", href: "/learn/python-dbt-pipeline" },
      { label: "Author analytics after a run", href: "/analytics" },
    ],
    tables: [
      "view_events",
      "post_stats_daily",
      "post_stats_lifetime",
      "user_interest",
      "etl_watermarks",
      "pipeline_runs",
    ],
  },
  {
    slug: "ranked-feed",
    title: "Ranked For You vs chronological Following",
    summary: "For You scores posts with engagement, affinity, and time decay — then freezes a snapshot so paging stays stable.",
    paragraphs: [
      "Following is still a JOIN on follows ordered by (created_at, id). For You pulls features from post_stats_lifetime (likes, reposts, replies, views, dwell), boosts authors you follow, multiplies hashtag affinity from user_interest, applies time decay, and downranks posts you already viewed. Own, blocked, and muted authors are excluded.",
      "Scores are computed with configurable weights (lib/ranking-config.ts), diversified by author, with a few exploration slots. The ordered list is written to ranked_feed_snapshots / ranked_feed_items so load-more uses a stable r|snapshot|position cursor. Cold start (no follows/interests) falls back to a trending window. Open Why am I seeing this? on a For You card and Under the Hood for the feature + ranking SQL. Full write-up: docs/scoring.md.",
    ],
    tryIt: [
      {
        label: "Open For You and Why am I seeing this?",
        href: "/feed",
        note: "Log in as anton_v, switch to For You, expand the ranking breakdown on a card.",
      },
      { label: "Browse a hashtag page", href: "/tags/ranking", note: "Seed posts use #ranking / #datascience / #feeds." },
      { label: "Schema: user_interest + ranked_feed_*", href: "/schema#user_interest" },
    ],
    tables: [
      "posts",
      "post_stats_lifetime",
      "user_interest",
      "hashtags",
      "post_hashtags",
      "ranked_feed_snapshots",
      "ranked_feed_items",
      "follows",
      "view_events",
    ],
  },
  {
    slug: "secure-reset",
    title: "Secure password reset (hashed tokens)",
    summary: "Reset links carry a random secret; the database stores only SHA-256(token). Tokens are single-use and expire in ~30 minutes.",
    paragraphs: [
      "Forgot-password never reveals whether an email or username exists — the API always returns the same message. When a match is found, the server generates a 32-byte URL-safe token, stores SHA-256(token) in password_reset_tokens, and writes a fake email to email_outbox (no SMTP). The link is /reset-password?token=…",
      "Redeeming the token looks up by hash, checks used_at and expires_at, marks the row used, bcrypt-hashes the new password, and bumps users.token_version so other JWTs (claim tv) fail. Open /dev/outbox in local/dev to read the message. Strength checks apply on change/reset (signup still allows the demo password).",
    ],
    tryIt: [
      { label: "Forgot password", href: "/forgot-password", note: "Then open /dev/outbox for the link." },
      { label: "Dev outbox", href: "/dev/outbox" },
      { label: "Account settings", href: "/settings/account", note: "Change password also bumps token_version." },
      { label: "Schema: password_reset_tokens", href: "/schema#password_reset_tokens" },
    ],
    tables: ["password_reset_tokens", "email_outbox", "users"],
  },
];

export function getLesson(slug: string): Lesson | undefined {
  return LESSONS.find((l) => l.slug === slug);
}

export function lessonSlugs(): string[] {
  return LESSONS.map((l) => l.slug);
}
