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
];

export function getLesson(slug: string): Lesson | undefined {
  return LESSONS.find((l) => l.slug === slug);
}

export function lessonSlugs(): string[] {
  return LESSONS.map((l) => l.slug);
}
