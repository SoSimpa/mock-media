/**
 * lib/warehouse/build.ts — SQLite OLTP → DuckDB/Parquet star schema (OLAP).
 *
 * Incremental via etl_watermarks pipeline='warehouse'. --full-rebuild truncates
 * facts/dims and reloads. Exports Parquet under warehouse/out/.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import duckdb from "duckdb";

/** Stable positive bigint-ish surrogate from a natural key string. */
function surrogateKey(natural: string): number {
  const hex = createHash("sha256").update(natural).digest("hex").slice(0, 15);
  return Number(BigInt("0x" + hex));
}

export function warehousePaths(root = process.env.WAREHOUSE_ROOT || path.join(process.cwd(), "warehouse")) {
  return {
    dir: root,
    out: path.join(root, "out"),
    db: path.join(root, "mock_media.duckdb"),
    models: path.join(root, "models"),
  };
}

export const PIPELINE = "warehouse";

export interface WarehouseBuildResult {
  engine: "duckdb";
  duckdb_path: string;
  parquet_dir: string;
  full_rebuild: boolean;
  rows: Record<string, number>;
  watermark_at: string | null;
  reconciliation: { check: string; ok: boolean; detail: string }[];
  elapsed_ms: number;
}

function dateSk(isoOrDate: string): number {
  const d = isoOrDate.slice(0, 10).replace(/-/g, "");
  return Number(d);
}

function openDuck(dbPath: string): Promise<{
  db: InstanceType<typeof duckdb.Database>;
  all: <T = Record<string, unknown>>(sql: string, ...params: unknown[]) => Promise<T[]>;
  run: (sql: string, ...params: unknown[]) => Promise<void>;
  close: () => Promise<void>;
}> {
  const db = new duckdb.Database(dbPath);
  const conn = db.connect();
  const all = <T = Record<string, unknown>>(sql: string, ...params: unknown[]) =>
    new Promise<T[]>((resolve, reject) => {
      conn.all(sql, ...params, (err: Error | null, rows: T[]) => {
        if (err) reject(err);
        else resolve(rows ?? []);
      });
    });
  const run = (sql: string, ...params: unknown[]) =>
    new Promise<void>((resolve, reject) => {
      conn.run(sql, ...params, (err: Error | null) => (err ? reject(err) : resolve()));
    });
  const close = () =>
    new Promise<void>((resolve, reject) => {
      conn.close((err) => {
        if (err) reject(err);
        else
          db.close((e) => {
            if (e) reject(e);
            else resolve();
          });
      });
    });
  return Promise.resolve({ db, all, run, close });
}

async function ensureSchema(run: (sql: string) => Promise<void>, modelsDir: string) {
  const schema = fs.readFileSync(path.join(modelsDir, "00_schema.sql"), "utf8");
  for (const stmt of schema.split(";").map((s) => s.trim()).filter(Boolean)) {
    await run(stmt);
  }
}

async function loadDimSurface(run: (sql: string, ...p: unknown[]) => Promise<void>) {
  const surfaces = [
    [1, "feed"],
    [2, "profile"],
    [3, "post"],
  ] as const;
  for (const [sk, code] of surfaces) {
    await run(
      `INSERT INTO dim_surface (surface_sk, surface_code) VALUES (?, ?)
       ON CONFLICT (surface_sk) DO UPDATE SET surface_code = excluded.surface_code`,
      sk,
      code,
    );
  }
}

function ensureDateRows(sqlite: Database.Database): { date_id: string; date_sk: number }[] {
  const bounds = sqlite
    .prepare(
      [
        "SELECT MIN(d) AS lo, MAX(d) AS hi FROM (",
        "  SELECT substr(created_at,1,10) AS d FROM users",
        "  UNION SELECT substr(created_at,1,10) FROM posts",
        "  UNION SELECT substr(started_at,1,10) FROM view_events",
        "  UNION SELECT substr(created_at,1,10) FROM likes",
        "  UNION SELECT date('now')",
        ")",
      ].join(" "),
    )
    .get() as { lo: string | null; hi: string | null };
  const lo = bounds.lo ?? "2026-11-01";
  const hi = bounds.hi ?? new Date().toISOString().slice(0, 10);
  const out: { date_id: string; date_sk: number }[] = [];
  const cur = new Date(lo + "T00:00:00.000Z");
  const end = new Date(hi + "T00:00:00.000Z");
  while (cur <= end) {
    const date_id = cur.toISOString().slice(0, 10);
    out.push({ date_id, date_sk: dateSk(date_id) });
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

export async function buildWarehouse(opts: {
  sqlitePath: string;
  fullRebuild?: boolean;
}): Promise<WarehouseBuildResult> {
  const t0 = Date.now();
  const paths = warehousePaths();
  const candidates = [
    paths.models,
    path.join(process.cwd(), "warehouse", "models"),
    path.join(__dirname, "..", "..", "warehouse", "models"),
  ];
  const resolvedModels = candidates.find((d) => fs.existsSync(path.join(d, "00_schema.sql")));
  if (!resolvedModels) throw new Error("warehouse/models/00_schema.sql not found");

  fs.mkdirSync(paths.out, { recursive: true });
  fs.mkdirSync(paths.dir, { recursive: true });

  if (opts.fullRebuild && fs.existsSync(paths.db)) {
    fs.unlinkSync(paths.db);
    try {
      fs.unlinkSync(paths.db + ".wal");
    } catch {
      /* none */
    }
  }

  const sqlite = new Database(opts.sqlitePath, { readonly: true });
  sqlite.pragma("foreign_keys = ON");

  const duck = await openDuck(paths.db);
  try {
    await ensureSchema(duck.run, resolvedModels);
    await loadDimSurface(duck.run);

    if (opts.fullRebuild) {
      await duck.run("DELETE FROM fact_post_views");
      await duck.run("DELETE FROM fact_engagement");
      await duck.run("DELETE FROM fact_posts");
      await duck.run("DELETE FROM dim_post");
      await duck.run("DELETE FROM dim_user");
      await duck.run("DELETE FROM dim_date");
      await duck.run(`DELETE FROM etl_watermarks WHERE pipeline = '${PIPELINE}'`);
    }

    // dim_date
    for (const d of ensureDateRows(sqlite)) {
      const dt = new Date(d.date_id + "T00:00:00.000Z");
      const dayOfWeek = ((dt.getUTCDay() + 6) % 7) + 1; // ISO
      const start = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
      const week = Math.ceil((((dt.getTime() - start.getTime()) / 86400000) + start.getUTCDay() + 1) / 7);
      await duck.run(
        `INSERT INTO dim_date (date_sk, date_id, year, month, day, week_of_year, day_of_week, is_weekend)
         VALUES (?, CAST(? AS DATE), ?, ?, ?, ?, ?, ?)
         ON CONFLICT (date_sk) DO NOTHING`,
        d.date_sk,
        d.date_id,
        dt.getUTCFullYear(),
        dt.getUTCMonth() + 1,
        dt.getUTCDate(),
        week,
        dayOfWeek,
        dayOfWeek >= 6,
      );
    }

    // dim_user
    const users = sqlite
      .prepare("SELECT id, username, display_name, created_at FROM users ORDER BY id")
      .all() as { id: number; username: string; display_name: string; created_at: string }[];
    for (const u of users) {
      await duck.run(
        `INSERT INTO dim_user (user_sk, user_id, username, display_name, created_at, signup_date)
         VALUES (?, ?, ?, ?, CAST(? AS TIMESTAMP), CAST(? AS DATE))
         ON CONFLICT (user_sk) DO UPDATE SET
           username = excluded.username,
           display_name = excluded.display_name`,
        u.id,
        u.id,
        u.username,
        u.display_name,
        u.created_at,
        u.created_at.slice(0, 10),
      );
    }

    // dim_post + fact_posts
    const posts = sqlite
      .prepare(
        [
          "SELECT p.id, p.author_id, p.body, p.created_at, p.media_path,",
          "  (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS like_count,",
          "  (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comment_count,",
          "  (SELECT COUNT(*) FROM reposts r WHERE r.post_id = p.id) AS repost_count,",
          "  (SELECT COUNT(*) FROM bookmarks b WHERE b.post_id = p.id) AS bookmark_count,",
          "  COALESCE((SELECT s.views FROM post_stats_lifetime s WHERE s.post_id = p.id), 0) AS view_count",
          "FROM posts p ORDER BY p.id",
        ].join(" "),
      )
      .all() as {
      id: number;
      author_id: number;
      body: string;
      created_at: string;
      media_path: string | null;
      like_count: number;
      comment_count: number;
      repost_count: number;
      bookmark_count: number;
      view_count: number;
    }[];

    for (const p of posts) {
      await duck.run(
        `INSERT INTO dim_post (post_sk, post_id, author_user_sk, body_preview, created_at, created_date, has_media)
         VALUES (?, ?, ?, ?, CAST(? AS TIMESTAMP), CAST(? AS DATE), ?)
         ON CONFLICT (post_sk) DO UPDATE SET
           body_preview = excluded.body_preview,
           has_media = excluded.has_media`,
        p.id,
        p.id,
        p.author_id,
        p.body.slice(0, 80),
        p.created_at,
        p.created_at.slice(0, 10),
        Boolean(p.media_path),
      );
      await duck.run(
        `INSERT INTO fact_posts (post_sk, author_user_sk, date_sk, created_at, like_count, comment_count, repost_count, bookmark_count, view_count)
         VALUES (?, ?, ?, CAST(? AS TIMESTAMP), ?, ?, ?, ?, ?)
         ON CONFLICT (post_sk) DO UPDATE SET
           like_count = excluded.like_count,
           comment_count = excluded.comment_count,
           repost_count = excluded.repost_count,
           bookmark_count = excluded.bookmark_count,
           view_count = excluded.view_count`,
        p.id,
        p.author_id,
        dateSk(p.created_at),
        p.created_at,
        p.like_count,
        p.comment_count,
        p.repost_count,
        p.bookmark_count,
        p.view_count,
      );
    }

    // Watermark for view events
    const wmRows = await duck.all<{ watermark_at: string | null; watermark_id: string | null }>(
      `SELECT watermark_at::VARCHAR AS watermark_at, watermark_id FROM etl_watermarks WHERE pipeline = ?`,
      PIPELINE,
    );
    const wm = opts.fullRebuild ? null : (wmRows[0] ?? null);

    let viewSql =
      "SELECT event_id, post_id, viewer_id, session_id, surface, started_at, dwell_ms, ingested_at FROM view_events";
    const viewParams: unknown[] = [];
    if (wm?.watermark_at) {
      viewSql +=
        " WHERE ingested_at > ? OR (ingested_at = ? AND event_id > ?) ORDER BY ingested_at, event_id";
      viewParams.push(wm.watermark_at, wm.watermark_at, wm.watermark_id ?? "");
    } else {
      viewSql += " ORDER BY ingested_at, event_id";
    }

    const views = sqlite.prepare(viewSql).all(...viewParams) as {
      event_id: string;
      post_id: number;
      viewer_id: number | null;
      session_id: string;
      surface: string;
      started_at: string;
      dwell_ms: number;
      ingested_at: string;
    }[];

    const surfaceSk: Record<string, number> = { feed: 1, profile: 2, post: 3 };
    let tipAt: string | null = wm?.watermark_at ?? null;
    let tipId: string | null = wm?.watermark_id ?? null;

    for (const v of views) {
      const view_sk = surrogateKey("view:" + v.event_id);
      await duck.run(
        `INSERT INTO fact_post_views
          (view_sk, event_id, post_sk, user_sk, date_sk, surface_sk, session_id, dwell_ms, started_at, ingested_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS TIMESTAMP), CAST(? AS TIMESTAMP))
         ON CONFLICT (event_id) DO NOTHING`,
        view_sk,
        v.event_id,
        v.post_id,
        v.viewer_id,
        dateSk(v.started_at),
        surfaceSk[v.surface] ?? 3,
        v.session_id,
        v.dwell_ms,
        v.started_at,
        v.ingested_at,
      );
      tipAt = v.ingested_at;
      tipId = v.event_id;
    }

    // Engagement facts (full upsert by natural key — small local tables)
    const likes = sqlite
      .prepare("SELECT user_id, post_id, created_at FROM likes")
      .all() as { user_id: number; post_id: number; created_at: string }[];
    for (const l of likes) {
      const pk = `${l.user_id}:${l.post_id}`;
      const sk = surrogateKey("like:" + pk);
      await duck.run(
        `INSERT INTO fact_engagement
          (engagement_sk, event_type, actor_user_sk, post_sk, target_user_sk, date_sk, created_at, source_table, source_pk)
         VALUES (?, 'like', ?, ?, NULL, ?, CAST(? AS TIMESTAMP), 'likes', ?)
         ON CONFLICT (source_table, source_pk) DO NOTHING`,
        sk,
        l.user_id,
        l.post_id,
        dateSk(l.created_at),
        l.created_at,
        pk,
      );
    }

    const comments = sqlite
      .prepare("SELECT id, author_id, post_id, created_at FROM comments")
      .all() as { id: number; author_id: number; post_id: number; created_at: string }[];
    for (const c of comments) {
      const pk = String(c.id);
      const sk = surrogateKey("comment:" + pk);
      await duck.run(
        `INSERT INTO fact_engagement
          (engagement_sk, event_type, actor_user_sk, post_sk, target_user_sk, date_sk, created_at, source_table, source_pk)
         VALUES (?, 'comment', ?, ?, NULL, ?, CAST(? AS TIMESTAMP), 'comments', ?)
         ON CONFLICT (source_table, source_pk) DO NOTHING`,
        sk,
        c.author_id,
        c.post_id,
        dateSk(c.created_at),
        c.created_at,
        pk,
      );
    }

    const follows = sqlite
      .prepare("SELECT follower_id, followee_id, created_at FROM follows")
      .all() as { follower_id: number; followee_id: number; created_at: string }[];
    for (const f of follows) {
      const pk = `${f.follower_id}:${f.followee_id}`;
      const sk = surrogateKey("follow:" + pk);
      await duck.run(
        `INSERT INTO fact_engagement
          (engagement_sk, event_type, actor_user_sk, post_sk, target_user_sk, date_sk, created_at, source_table, source_pk)
         VALUES (?, 'follow', ?, NULL, ?, ?, CAST(? AS TIMESTAMP), 'follows', ?)
         ON CONFLICT (source_table, source_pk) DO NOTHING`,
        sk,
        f.follower_id,
        f.followee_id,
        dateSk(f.created_at),
        f.created_at,
        pk,
      );
    }

    if (tipAt) {
      await duck.run(
        `INSERT INTO etl_watermarks (pipeline, watermark_at, watermark_id, updated_at)
         VALUES (?, CAST(? AS TIMESTAMP), ?, CURRENT_TIMESTAMP)
         ON CONFLICT (pipeline) DO UPDATE SET
           watermark_at = excluded.watermark_at,
           watermark_id = excluded.watermark_id,
           updated_at = excluded.updated_at`,
        PIPELINE,
        tipAt,
        tipId,
      );
    }

    // Export Parquet
    const tables = [
      "dim_date",
      "dim_user",
      "dim_post",
      "dim_surface",
      "fact_post_views",
      "fact_engagement",
      "fact_posts",
    ];
    const rows: Record<string, number> = {};
    for (const t of tables) {
      const countRows = await duck.all<{ n: number }>(`SELECT COUNT(*)::INTEGER AS n FROM ${t}`);
      rows[t] = countRows[0]?.n ?? 0;
      const outPath = path.join(paths.out, `${t}.parquet`).replace(/\\/g, "/");
      await duck.run(`COPY (SELECT * FROM ${t}) TO '${outPath}' (FORMAT PARQUET)`);
    }

    // Reconciliation vs SQLite
    const sqliteUsers = (sqlite.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n;
    const sqlitePosts = (sqlite.prepare("SELECT COUNT(*) AS n FROM posts").get() as { n: number }).n;
    const sqliteViews = (sqlite.prepare("SELECT COUNT(*) AS n FROM view_events").get() as { n: number }).n;
    const sqliteLikes = (sqlite.prepare("SELECT COUNT(*) AS n FROM likes").get() as { n: number }).n;

    const reconciliation = [
      {
        check: "dim_user_vs_users",
        ok: rows.dim_user === sqliteUsers,
        detail: `duck=${rows.dim_user} sqlite=${sqliteUsers}`,
      },
      {
        check: "dim_post_vs_posts",
        ok: rows.dim_post === sqlitePosts,
        detail: `duck=${rows.dim_post} sqlite=${sqlitePosts}`,
      },
      {
        check: "fact_post_views_vs_view_events",
        ok: rows.fact_post_views === sqliteViews,
        detail: `duck=${rows.fact_post_views} sqlite=${sqliteViews}`,
      },
      {
        check: "fact_engagement_likes_subset",
        ok: rows.fact_engagement! >= sqliteLikes,
        detail: `duck_engagement=${rows.fact_engagement} sqlite_likes=${sqliteLikes}`,
      },
    ];

    const meta = {
      built_at: new Date().toISOString(),
      engine: "duckdb",
      duckdb_path: paths.db,
      parquet_dir: paths.out,
      rows,
      watermark_at: tipAt,
      watermark_id: tipId,
      reconciliation,
    };
    fs.writeFileSync(path.join(paths.dir, "_meta.json"), JSON.stringify(meta, null, 2));

    return {
      engine: "duckdb",
      duckdb_path: paths.db,
      parquet_dir: paths.out,
      full_rebuild: Boolean(opts.fullRebuild),
      rows,
      watermark_at: tipAt,
      reconciliation,
      elapsed_ms: Date.now() - t0,
    };
  } finally {
    await duck.close();
    sqlite.close();
  }
}

/** Re-run build and assert reconciliation all ok (for tests). */
export async function assertWarehouseReconciles(sqlitePath: string) {
  const first = await buildWarehouse({ sqlitePath, fullRebuild: true });
  const second = await buildWarehouse({ sqlitePath, fullRebuild: false });
  const bad = first.reconciliation.filter((r) => !r.ok);
  if (bad.length) throw new Error("Warehouse reconciliation failed: " + JSON.stringify(bad));
  // Idempotent: second run should not inflate view facts when no new events
  if (second.rows.fact_post_views !== first.rows.fact_post_views) {
    throw new Error("Idempotent re-run changed fact_post_views count");
  }
  return { first, second };
}
