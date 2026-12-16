# Integrity Checks — Mock Media (SQLite)

Owner: Database Manager. Audience: Bug Tester.
Database: `data/app.db`, built from `db/schema.sql` + `db/seed.sql`.

```bash
mkdir -p data && rm -f data/app.db data/app.db-wal data/app.db-shm
sqlite3 -bail data/app.db < db/schema.sql
sqlite3 -bail data/app.db < db/seed.sql
# Seed counts: 10 users, 24 posts, 28 comments, 55 likes, 28 follows
```

**Always start test sessions with `PRAGMA foreign_keys = ON;`** — SQLite defaults it OFF per connection, and the setting is not stored in the file. Use a throwaway copy (`cp data/app.db /tmp/qa.db`) for destructive tests.
Every failing statement below should raise an error; every "accepted" case should succeed.

Demo password for all seeded users: `password123`.

## users

| # | Rule | Enforced by | How to test | Expected |
|---|---|---|---|---|
| U1 | username unique | `UNIQUE (username)` | `INSERT INTO users(username,email,password_hash,display_name) VALUES ('anton_v','new@example.com','<60-char bcrypt hash>','N');` | `UNIQUE constraint failed: users.username` |
| U2 | email unique | `UNIQUE (email)` | same, with `('new_user','anton@example.com',...)` | `UNIQUE constraint failed: users.email` |
| U3 | username/email stored lowercase (case-insensitive uniqueness) | `CHECK (username = lower(username))`, `CHECK (email = lower(email))`; app lowercases before insert | insert username `Anton_X` or email `ANTON@example.com` | `CHECK constraint failed` |
| U4 | username 3–30 chars, only `[a-z0-9_]` | CHECK length + `NOT GLOB '*[^a-z0-9_]*'` | insert username `ab`, `bob smith`, `bob<script>` | `CHECK constraint failed` |
| U5 | email has sane format | CHECK length, `LIKE '%_@_%.__%'`, `NOT GLOB '*[^a-z0-9._%+-@]*'`, exactly one `@`; stricter regex at API layer (`isValidEmail` in `lib/auth.ts`) | insert `g@x.<script>`, `h k@x.com`, `a@@b.cc`, `no-at-sign.com` | `CHECK constraint failed` |
| U6 | password_hash must look like bcrypt (no plaintext) | `CHECK (length = 60)`, `CHECK GLOB '$2[aby]$[0-9][0-9]$*'` | insert `password_hash = 'password123'` | `CHECK constraint failed` |
| U7 | display_name 1–50 non-blank chars | CHECK | insert display_name `'   '` | `CHECK constraint failed` |
| U8 | bio ≤ 280 chars | CHECK | insert 281-char bio | `CHECK constraint failed` |
| U9 | avatar_url only http(s):// or relative `/...` (not `//...`) | CHECK | `UPDATE users SET avatar_url='javascript:alert(1)' WHERE id=1;` ; also `data:text/html,x`, `//evil.com/a.png` | `CHECK constraint failed`; `https://example.com/a.png` and `/avatars/1.png` accepted. BUG-008: backslashes are rejected too (`instr(avatar_url, char(92)) = 0`), because browsers treat `\` as `/`, so `/\evil.com` would become `//evil.com`. Bind the value as a parameter so the shell does not eat backslashes: `/\evil.com`, `/\\evil.com`, `\\evil.com` must all fail; whitespace and control characters also fail |
| U10 | updated_at maintained | trigger `trg_users_updated_at` | `UPDATE users SET bio='x' WHERE id=3; SELECT created_at, updated_at FROM users WHERE id=3;` | `updated_at` > `created_at` |

## posts

| # | Rule | Enforced by | How to test | Expected |
|---|---|---|---|---|
| P1 | author must exist | FK `author_id → users.id` | `INSERT INTO posts(author_id, body) VALUES (999, 'hi');` | `FOREIGN KEY constraint failed` |
| P2 | body 1–280 chars, not whitespace | CHECK | insert body `'   '` or 281 chars | `CHECK constraint failed` |
| P3 | deleting a user deletes their posts | `ON DELETE CASCADE` | `BEGIN; DELETE FROM users WHERE id=6; SELECT COUNT(*) FROM posts WHERE author_id=6; ROLLBACK;` | 0 |
| P4 | deleting a post deletes its comments and likes | `ON DELETE CASCADE` | `BEGIN; DELETE FROM posts WHERE id=1; SELECT COUNT(*) FROM comments WHERE post_id=1; SELECT COUNT(*) FROM likes WHERE post_id=1; ROLLBACK;` | 0, 0 |

## comments

| # | Rule | Enforced by | How to test | Expected |
|---|---|---|---|---|
| C1 | post and author must exist | FKs | insert comment with `post_id = 999` | `FOREIGN KEY constraint failed` |
| C2 | reply parent must be on the same post | composite FK `(parent_comment_id, post_id) → comments(id, post_id)` | comment 1 is on post 1: `INSERT INTO comments(post_id,author_id,parent_comment_id,body) VALUES (2,1,1,'x');` | `FOREIGN KEY constraint failed` |
| C3 | comment cannot be its own parent | CHECK | `INSERT INTO comments(id,post_id,author_id,parent_comment_id,body) VALUES (500,1,1,500,'x');` | `CHECK constraint failed` |
| C4 | parent cannot change after insert (prevents reply cycles A→B→A) | trigger `trg_comments_parent_immutable` | `UPDATE comments SET parent_comment_id = 2 WHERE id = 1;` | aborted: `parent_comment_id cannot be changed after insert` |
| C5 | deleting a parent comment deletes its replies | `ON DELETE CASCADE` | `BEGIN; DELETE FROM comments WHERE id=1; SELECT COUNT(*) FROM comments WHERE parent_comment_id=1; ROLLBACK;` | 0 |

## likes

| # | Rule | Enforced by | How to test | Expected |
|---|---|---|---|---|
| L1 | no double-like | composite `PRIMARY KEY (user_id, post_id)` | `INSERT INTO likes(user_id,post_id) VALUES (2,1);` (already seeded) | `UNIQUE constraint failed` (or ignored with `ON CONFLICT DO NOTHING`, which `likePost` uses) |
| L2 | user and post must exist | FKs | insert like with `post_id = 999` | `FOREIGN KEY constraint failed` |
| L3 | cascade on user/post delete | `ON DELETE CASCADE` | see P3/P4 | rows removed |

## follows

| # | Rule | Enforced by | How to test | Expected |
|---|---|---|---|---|
| F1 | no self-follow | `CHECK (follower_id <> followee_id)` | `INSERT INTO follows(follower_id,followee_id) VALUES (1,1);` | `CHECK constraint failed` |
| F2 | no duplicate follow | composite `PRIMARY KEY (follower_id, followee_id)` | `INSERT INTO follows(follower_id,followee_id) VALUES (1,2);` (seeded) | `UNIQUE constraint failed` |
| F3 | both users must exist | FKs | `INSERT INTO follows(follower_id,followee_id) VALUES (1,999);` | `FOREIGN KEY constraint failed` |
| F4 | cascade on user delete | `ON DELETE CASCADE` | `BEGIN; DELETE FROM users WHERE id=6; SELECT COUNT(*) FROM follows WHERE follower_id=6 OR followee_id=6; ROLLBACK;` | 0 |

## Whole database

| # | Rule | How to test | Expected |
|---|---|---|---|
| G1 | No orphan rows | `PRAGMA foreign_key_check;` | empty |
| G2 | File integrity | `PRAGMA integrity_check;` | `ok` |
| G3 | App connection enforces FKs | `getDb().pragma("foreign_keys", { simple: true })` in `lib/db.ts` | `1` |
| G4 | Feed query uses indexes | `EXPLAIN QUERY PLAN <SQL.feed from lib/db.ts>` with literals | `SEARCH ... USING INDEX idx_posts_author_created`, `SEARCH follows USING PRIMARY KEY` |
| G5 | D16 feed keyset paging on (created_at, id) | Insert a post with an older timestamp: `INSERT INTO posts(author_id, body, created_at, updated_at) VALUES (2, 'backdated', '2026-12-11T00:00:00.000Z', '2026-12-11T00:00:00.000Z');` then page through `GET /api/feed?limit=5` following `next_cursor` until null | Every visible post appears exactly once, in `created_at DESC, id DESC` order, including the backdated post in its timestamp position |
| G6 | Keyset predicate plan | `EXPLAIN QUERY PLAN` on `SQL.feed` / `SQL.globalFeed` with a cursor | Uses `idx_posts_author_created` / `idx_posts_created`; no duplicates or skips across pages |

## Application-level checks (lib/auth.ts, lib/db.ts)

| # | Rule | How to test | Expected |
|---|---|---|---|
| A1 | Password 8–72 UTF-8 **bytes** | `hashPassword("a".repeat(73))` or 19 emoji (76 bytes) | throws `PasswordError`; `validatePassword` returns a message |
| A2 | Over-long candidate never matches | `verifyPassword("a".repeat(72)+"X", await hashPassword("a".repeat(72)))` | `false` |
| A3 | JWT without `exp` rejected | sign `{username, sub, iss, iat}` with the real secret, no `exp`; `verifyJwt` | `{ ok: false, reason: "invalid" }` |
| A4 | Only HS256 accepted; tampered / expired rejected | see QA J-tests | rejected |
| A5 | Email validation | `isValidEmail` | rejects spaces, `<>`, double `@`, missing dot |
| A6 | avatar_url validation | `isValidAvatarUrl` | rejects `javascript:`, `data:`, `//host`, any backslash (`/\evil.com`, `/\\evil.com`, `\\evil.com`), whitespace and control characters; accepts `/avatars/a.png`, `https://x.com/a.png` |
| A7 | Raw FK errors mapped | like/unlike/create post/comment when the referenced row is missing | `DbError` NOT_FOUND (HTTP 404), never a 500 |
