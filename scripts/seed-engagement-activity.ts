/**
 * Extend SQLite with multi-week activity for retention / DAU demos.
 * Spreads likes + view_events across weeks; optionally backdates some user created_at.
 *
 * Usage: npm run seed:engagement -- --weeks=8
 */
import { randomBytes } from "node:crypto";
import { getDb, closeDb } from "../lib/db";

function argNum(name: string, fallback: number): number {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (!hit) return fallback;
  const n = Number(hit.split("=")[1]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

const weeks = argNum("weeks", 8);
const db = getDb();
const users = db.prepare("SELECT id FROM users ORDER BY id").all() as { id: number }[];
const posts = db.prepare("SELECT id, author_id FROM posts ORDER BY id").all() as {
  id: number;
  author_id: number;
}[];

if (users.length === 0 || posts.length === 0) {
  console.error("Need seeded users/posts");
  closeDb();
  process.exit(1);
}

// Stagger signup dates across weeks (keep order; only touch demo users).
const updateUser = db.prepare(
  "UPDATE users SET created_at = @created_at, updated_at = @created_at WHERE id = @id",
);
users.forEach((u, i) => {
  const weekBack = i % weeks;
  const day = new Date(Date.now() - weekBack * 7 * 86_400_000 - (i % 5) * 86_400_000);
  updateUser.run({ id: u.id, created_at: day.toISOString() });
});

const insertLike = db.prepare(
  "INSERT OR IGNORE INTO likes (user_id, post_id, created_at) VALUES (@user_id, @post_id, @created_at)",
);
const insertView = db.prepare(
  [
    "INSERT OR IGNORE INTO view_events",
    "(event_id, post_id, viewer_id, session_id, surface, started_at, dwell_ms, ingested_at)",
    "VALUES (@event_id, @post_id, @viewer_id, @session_id, @surface, @started_at, @dwell_ms, @ingested_at)",
  ].join(" "),
);

let likes = 0;
let views = 0;
const prefix = "eng_" + randomBytes(3).toString("hex") + "_";

const tx = db.transaction(() => {
  for (let w = 0; w < weeks; w++) {
    for (let i = 0; i < 40; i++) {
      const user = users[(w * 3 + i) % users.length]!;
      const post = posts[(w * 5 + i) % posts.length]!;
      const when = new Date(Date.now() - w * 7 * 86_400_000 - (i % 6) * 3_600_000).toISOString();
      likes += insertLike.run({ user_id: user.id, post_id: post.id, created_at: when }).changes;
      views += insertView.run({
        event_id: prefix + String(w * 100 + i).padStart(6, "0"),
        post_id: post.id,
        viewer_id: user.id,
        session_id: "sess_" + randomBytes(6).toString("hex"),
        surface: i % 3 === 0 ? "feed" : i % 3 === 1 ? "profile" : "post",
        started_at: when,
        dwell_ms: 1000 + (i % 20) * 500,
        ingested_at: when,
      }).changes;
    }
  }
});
tx();

console.log(
  JSON.stringify(
    {
      weeks,
      likes_inserted: likes,
      views_inserted: views,
      users_backdated: users.length,
      hint: "npm run etl:views && open /insights",
    },
    null,
    2,
  ),
);
closeDb();
