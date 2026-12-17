-- db/seed.sql — demo data for Mock Media (Milestone 2 foundation)
-- Owner: Database Manager.
--
-- Apply AFTER db/schema.sql (prefer: npm run db:reset or npm run db:seed):
--   mkdir -p data && rm -f data/app.db
--   sqlite3 data/app.db < db/schema.sql
--   sqlite3 data/app.db < db/seed.sql
--
-- DEMO LOGIN CREDENTIALS (educational project; not real accounts):
--   Every seeded user has the password:  password123
--   Log in with any username below, e.g.  anton_v / password123
--   Usernames: anton_v, maya_chen, leo_park, sofia_rossi, jamal_wright,
--              emma_nilsen, diego_alvarez, priya_shah, noah_kim, zara_okafor
--
-- Each password_hash is a real bcrypt hash produced by bcryptjs with cost 10.
-- Format: $2b$10$<22-char salt><31-char hash>. Every user got a fresh random
-- salt, so the hashes differ even though the password is the same.
-- To regenerate:  node -e "console.log(require('bcryptjs').hashSync('password123', 10))"
--
-- Seed counts (approx): 10 users, 25 posts (incl. one quote), 28 comments,
-- 55 likes, 28 follows, hashtags/mentions, bookmarks, reposts, notifications,
-- one DM thread, sample block/mute/report. FTS indexes fill via triggers.

PRAGMA foreign_keys = ON;

BEGIN;

DELETE FROM ranked_feed_items;
DELETE FROM ranked_feed_snapshots;
DELETE FROM user_interest;
DELETE FROM view_events;
DELETE FROM post_stats_daily;
DELETE FROM post_stats_lifetime;
DELETE FROM etl_watermarks;
DELETE FROM media;
DELETE FROM messages;
DELETE FROM conversations;
DELETE FROM reports;
DELETE FROM blocks;
DELETE FROM mutes;
DELETE FROM notifications;
DELETE FROM bookmarks;
DELETE FROM reposts;
DELETE FROM mentions;
DELETE FROM post_hashtags;
DELETE FROM hashtags;
DELETE FROM likes;
DELETE FROM follows;
DELETE FROM comments;
DELETE FROM posts;
DELETE FROM users;

INSERT INTO users (id, username, email, password_hash, display_name, bio, avatar_url, created_at, updated_at) VALUES
  (1,  'anton_v',      'anton@example.com',  '$2b$10$med6V2QdzUWve9WKX45wpui3WLDzJu5ZQ81HqWq/E1RtiN02HRHa2', 'Anton Vulaj',    'Computational data science @ MSU. SQL, stats, and too much coffee.', NULL, '2026-11-01T14:02:11.000Z', '2026-11-01T14:02:11.000Z'),
  (2,  'maya_chen',    'maya@example.com',   '$2b$10$PgnLzeFBLstTrwZcPjhhPeVDnODroPth4oujjIhpWkYEM1Oaaw.sa', 'Maya Chen',      'Data engineer. Pipelines, dbt, and ducks.',                          NULL, '2026-11-01T15:20:45.000Z', '2026-11-01T15:20:45.000Z'),
  (3,  'leo_park',     'leo@example.com',    '$2b$10$AOULjpVXiHETsybBXY0LO.d7ipHTw9uCe1rMoBQcrie0.L6B8ZZ1W', 'Leo Park',       'Frontend dev. Making charts that people actually read.',             NULL, '2026-11-02T09:11:03.000Z', '2026-11-02T09:11:03.000Z'),
  (4,  'sofia_rossi',  'sofia@example.com',  '$2b$10$peFde9hK3gqwaGvHBgpu0uc.yiFj0jThuV/CeMnsFZLpyFh32Nbq.', 'Sofia Rossi',    'Grad student in statistics. Bayesian at heart.',                     NULL, '2026-11-02T18:47:30.000Z', '2026-11-02T18:47:30.000Z'),
  (5,  'jamal_wright', 'jamal@example.com',  '$2b$10$yhPXmub591IqtEAMhmpEc.w0YUhnF87MbbnKsNjdmPYSCcbUVkOJq', 'Jamal Wright',   'Security nerd. Hash your passwords, folks.',                         NULL, '2026-11-03T11:05:19.000Z', '2026-11-03T11:05:19.000Z'),
  (6,  'emma_nilsen',  'emma@example.com',   '$2b$10$Rv9omluph9AoSM7ynP2.rOYFV4KyTe3REoOHTVN7.K1JQEPLe6PeW', 'Emma Nilsen',    'Runner, photographer, occasional SQL tuner.',                        NULL, '2026-11-03T20:33:52.000Z', '2026-11-03T20:33:52.000Z'),
  (7,  'diego_alvarez','diego@example.com',  '$2b$10$G0eJpwVBaxuLRoZRRINBVeF1nTZKVKPNEveKGQhkhiP9mAwFfP0Be', 'Diego Alvarez',  'Backend engineer. Postgres by day, SQLite by night.',                NULL, '2026-11-04T08:15:07.000Z', '2026-11-04T08:15:07.000Z'),
  (8,  'priya_shah',   'priya@example.com',  '$2b$10$rjLZv16XVYMY3hpA3n3JBuWORWYoNaG7qoFmB3KIk8r3Yrdc7Sw9a', 'Priya Shah',     'ML researcher. Ask me about embeddings.',                            NULL, '2026-11-04T16:58:41.000Z', '2026-11-04T16:58:41.000Z'),
  (9,  'noah_kim',     'noah@example.com',   '$2b$10$VWD2Y8L/B9L.ezETSs5cwuGENmRxnyKGiTc3pwamjLBEWXQuZQr1u', 'Noah Kim',       'CS junior. Building side projects until graduation.',                NULL, '2026-11-05T13:26:28.000Z', '2026-11-05T13:26:28.000Z'),
  (10, 'zara_okafor',  'zara@example.com',   '$2b$10$wkOpk1xWfpbON.Fuy5aqJeX77.XR4vX2rMM3dQMwwoFB7k3UNbOwy', 'Zara Okafor',    'Product designer who loves a good ER diagram.',                      NULL, '2026-11-05T19:40:14.000Z', '2026-11-05T19:40:14.000Z');

INSERT INTO posts (id, author_id, body, created_at, updated_at) VALUES
  (1,  1,  'Finally got foreign keys working in SQLite. Reminder: PRAGMA foreign_keys = ON, every connection!', '2026-12-10T14:00:00.000Z', '2026-12-10T14:00:00.000Z'),
  (2,  2,  'Hot take: a well-placed index beats a bigger server.',                                          '2026-12-10T15:12:00.000Z', '2026-12-10T15:12:00.000Z'),
  (3,  3,  'Redesigned the feed cards today. Less border, more whitespace.',                                 '2026-12-10T17:45:00.000Z', '2026-12-10T17:45:00.000Z'),
  (4,  5,  'If your password table has a "password" column instead of "password_hash", we need to talk.',    '2026-12-11T09:03:00.000Z', '2026-12-11T09:03:00.000Z'),
  (5,  4,  'Spent the morning on Bayes theorem problem sets. Priors are just opinions with math.',           '2026-12-11T10:30:00.000Z', '2026-12-11T10:30:00.000Z'),
  (6,  1,  'Studying for finals with a side project. Totally balanced.',                                    '2026-12-11T19:20:00.000Z', '2026-12-11T19:20:00.000Z'),
  (7,  6,  'Morning run along the river. Frost everywhere, worth it.',                                      '2026-12-12T12:05:00.000Z', '2026-12-12T12:05:00.000Z'),
  (8,  7,  'EXPLAIN QUERY PLAN is the most underrated debugging tool in SQLite.',                            '2026-12-12T14:40:00.000Z', '2026-12-12T14:40:00.000Z'),
  (9,  8,  'New paper on retrieval-augmented models dropped. Weekend reading sorted.',                       '2026-12-12T16:22:00.000Z', '2026-12-12T16:22:00.000Z'),
  (10, 2,  'Normalized my schema to 3NF and deleted three redundant columns. Feels great.',                  '2026-12-12T21:10:00.000Z', '2026-12-12T21:10:00.000Z'),
  (11, 9,  'Day 3 of learning TypeScript generics. Day 3 of being confused by TypeScript generics.',         '2026-12-13T11:00:00.000Z', '2026-12-13T11:00:00.000Z'),
  (12, 10, 'Drew the ER diagram for our social app. Five tables, lots of arrows.',                           '2026-12-13T13:35:00.000Z', '2026-12-13T13:35:00.000Z'),
  (13, 3,  'Dark mode or light mode? Wrong answers only.',                                                  '2026-12-13T18:50:00.000Z', '2026-12-13T18:50:00.000Z'),
  (14, 5,  'JWTs are signed, not encrypted. Anyone can read the payload. Do not put secrets in it.',          '2026-12-13T20:15:00.000Z', '2026-12-13T20:15:00.000Z'),
  (15, 4,  'Snow day! Lectures moved online.',                                                              '2026-12-14T08:45:00.000Z', '2026-12-14T08:45:00.000Z'),
  (16, 6,  'Golden hour photos from the weekend. The lake was completely still.',                            '2026-12-14T15:30:00.000Z', '2026-12-14T15:30:00.000Z'),
  (17, 7,  'Parameterized queries: because Bobby Tables deserves a proper education.',                       '2026-12-14T17:05:00.000Z', '2026-12-14T17:05:00.000Z'),
  (18, 1,  'Home feed query is just a join between follows and posts. Relational databases are elegant.',    '2026-12-14T22:40:00.000Z', '2026-12-14T22:40:00.000Z'),
  (19, 8,  'Trained a tiny classifier on campus coffee shop wait times. Accuracy: acceptable.',              '2026-12-15T10:18:00.000Z', '2026-12-15T10:18:00.000Z'),
  (20, 9,  'Shipped my first pull request review. Felt like a real engineer for five minutes.',              '2026-12-15T14:55:00.000Z', '2026-12-15T14:55:00.000Z'),
  (21, 10, 'Reminder that empty states deserve good design too.',                                            '2026-12-15T16:30:00.000Z', '2026-12-15T16:30:00.000Z'),
  (22, 2,  'Migrated a cron job to run in UTC. Future me says thanks.',                                      '2026-12-15T20:12:00.000Z', '2026-12-15T20:12:00.000Z'),
  (23, 5,  'Salt is not secret, but it must be unique per password. bcrypt stores it inside the hash.',      '2026-12-16T09:25:00.000Z', '2026-12-16T09:25:00.000Z'),
  (24, 1,  'Mock media app milestone 1 almost done. Team work!',                                            '2026-12-16T18:00:00.000Z', '2026-12-16T18:00:00.000Z');

-- Comments. parent_comment_id NULL = top-level comment; otherwise a reply.
INSERT INTO comments (id, post_id, author_id, parent_comment_id, body, created_at, updated_at) VALUES
  (1,  1,  7,  NULL, 'TIL. I always assumed it was on by default.',                   '2026-12-10T14:10:00.000Z', '2026-12-10T14:10:00.000Z'),
  (2,  1,  1,  1,    'Nope, it is per connection. Easy to miss.',                     '2026-12-10T14:15:00.000Z', '2026-12-10T14:15:00.000Z'),
  (3,  1,  2,  NULL, 'Same gotcha bit me last semester.',                             '2026-12-10T14:40:00.000Z', '2026-12-10T14:40:00.000Z'),
  (4,  2,  1,  NULL, 'Agreed, until the index slows down your writes.',               '2026-12-10T15:30:00.000Z', '2026-12-10T15:30:00.000Z'),
  (5,  2,  2,  4,    'Fair trade for a read-heavy feed.',                             '2026-12-10T15:35:00.000Z', '2026-12-10T15:35:00.000Z'),
  (6,  4,  3,  NULL, 'Saving this one.',                                              '2026-12-11T09:20:00.000Z', '2026-12-11T09:20:00.000Z'),
  (7,  4,  9,  NULL, 'What about argon2?',                                            '2026-12-11T09:45:00.000Z', '2026-12-11T09:45:00.000Z'),
  (8,  4,  5,  7,    'Also great. The key is a slow, salted hash, not the brand.',     '2026-12-11T09:50:00.000Z', '2026-12-11T09:50:00.000Z'),
  (9,  5,  8,  NULL, 'Stealing that line for my slides.',                             '2026-12-11T11:00:00.000Z', '2026-12-11T11:00:00.000Z'),
  (10, 8,  2,  NULL, 'Plus one. Found a full table scan in seconds.',                  '2026-12-12T15:00:00.000Z', '2026-12-12T15:00:00.000Z'),
  (11, 8,  7,  10,   'Exactly why I check it before shipping.',                       '2026-12-12T15:05:00.000Z', '2026-12-12T15:05:00.000Z'),
  (12, 10, 4,  NULL, 'Did the query plans change?',                                   '2026-12-12T21:30:00.000Z', '2026-12-12T21:30:00.000Z'),
  (13, 11, 3,  NULL, 'It gets better. Then you meet conditional types.',               '2026-12-13T11:30:00.000Z', '2026-12-13T11:30:00.000Z'),
  (14, 12, 1,  NULL, 'Love it. Can you share the source file?',                        '2026-12-13T13:50:00.000Z', '2026-12-13T13:50:00.000Z'),
  (15, 12, 10, 14,   'Sure, posting it in the repo tonight.',                          '2026-12-13T14:00:00.000Z', '2026-12-13T14:00:00.000Z'),
  (16, 13, 6,  NULL, 'Dark mode, always.',                                            '2026-12-13T19:00:00.000Z', '2026-12-13T19:00:00.000Z'),
  (17, 13, 10, NULL, 'Light mode with good contrast.',                                '2026-12-13T19:10:00.000Z', '2026-12-13T19:10:00.000Z'),
  (18, 14, 1,  NULL, 'This should be on a poster in every CS lab.',                    '2026-12-13T20:30:00.000Z', '2026-12-13T20:30:00.000Z'),
  (19, 17, 5,  NULL, 'Little Bobby Tables, the legend.',                              '2026-12-14T17:20:00.000Z', '2026-12-14T17:20:00.000Z'),
  (20, 18, 7,  NULL, 'Add your own posts with a UNION and it reads nicely.',           '2026-12-14T22:55:00.000Z', '2026-12-14T22:55:00.000Z'),
  (21, 18, 1,  20,   'Or an OR in the WHERE clause. Trying both.',                    '2026-12-14T23:00:00.000Z', '2026-12-14T23:00:00.000Z'),
  (22, 19, 9,  NULL, 'What was the feature set?',                                     '2026-12-15T10:40:00.000Z', '2026-12-15T10:40:00.000Z'),
  (23, 19, 8,  22,   'Hour of day, weekday, and whether it was raining.',             '2026-12-15T10:45:00.000Z', '2026-12-15T10:45:00.000Z'),
  (24, 22, 7,  NULL, 'UTC everywhere is the only way.',                               '2026-12-15T20:30:00.000Z', '2026-12-15T20:30:00.000Z'),
  (25, 23, 2,  NULL, 'The Under the Hood panel shows this really well.',               '2026-12-16T09:40:00.000Z', '2026-12-16T09:40:00.000Z'),
  (26, 24, 10, NULL, 'Congrats team!',                                                '2026-12-16T18:10:00.000Z', '2026-12-16T18:10:00.000Z'),
  (27, 24, 3,  NULL, 'On to milestone 2.',                                            '2026-12-16T18:20:00.000Z', '2026-12-16T18:20:00.000Z'),
  (28, 6,  9,  NULL, 'Relatable.',                                                    '2026-12-11T19:45:00.000Z', '2026-12-11T19:45:00.000Z');

INSERT INTO follows (follower_id, followee_id, created_at) VALUES
  (1, 2, '2026-11-06T10:00:00.000Z'), (1, 3, '2026-11-06T10:01:00.000Z'), (1, 5, '2026-11-06T10:02:00.000Z'),
  (1, 7, '2026-11-07T10:00:00.000Z'), (1, 10, '2026-11-07T10:01:00.000Z'),
  (2, 1, '2026-11-06T11:00:00.000Z'), (2, 4, '2026-11-06T11:01:00.000Z'), (2, 8, '2026-11-06T11:02:00.000Z'),
  (3, 1, '2026-11-06T12:00:00.000Z'), (3, 10, '2026-11-06T12:01:00.000Z'), (3, 6, '2026-11-06T12:02:00.000Z'),
  (4, 2, '2026-11-07T12:00:00.000Z'), (4, 8, '2026-11-07T12:01:00.000Z'),
  (5, 1, '2026-11-07T13:00:00.000Z'), (5, 7, '2026-11-07T13:01:00.000Z'),
  (6, 3, '2026-11-08T09:00:00.000Z'), (6, 1, '2026-11-08T09:01:00.000Z'),
  (7, 1, '2026-11-08T10:00:00.000Z'), (7, 2, '2026-11-08T10:01:00.000Z'), (7, 5, '2026-11-08T10:02:00.000Z'),
  (8, 4, '2026-11-08T11:00:00.000Z'), (8, 2, '2026-11-08T11:01:00.000Z'),
  (9, 1, '2026-11-09T09:00:00.000Z'), (9, 3, '2026-11-09T09:01:00.000Z'), (9, 8, '2026-11-09T09:02:00.000Z'),
  (10, 1, '2026-11-09T10:00:00.000Z'), (10, 3, '2026-11-09T10:01:00.000Z'), (10, 6, '2026-11-09T10:02:00.000Z');

INSERT INTO likes (user_id, post_id, created_at) VALUES
  (2, 1, '2026-12-10T14:05:00.000Z'), (3, 1, '2026-12-10T14:20:00.000Z'), (7, 1, '2026-12-10T14:30:00.000Z'), (5, 1, '2026-12-10T15:00:00.000Z'),
  (1, 2, '2026-12-10T15:20:00.000Z'), (7, 2, '2026-12-10T15:25:00.000Z'), (4, 2, '2026-12-10T16:00:00.000Z'),
  (1, 3, '2026-12-10T18:00:00.000Z'), (10, 3, '2026-12-10T18:10:00.000Z'),
  (1, 4, '2026-12-11T09:10:00.000Z'), (2, 4, '2026-12-11T09:15:00.000Z'), (9, 4, '2026-12-11T09:30:00.000Z'), (7, 4, '2026-12-11T10:00:00.000Z'), (3, 4, '2026-12-11T10:10:00.000Z'),
  (2, 5, '2026-12-11T10:40:00.000Z'), (8, 5, '2026-12-11T10:50:00.000Z'),
  (9, 6, '2026-12-11T19:30:00.000Z'),
  (3, 7, '2026-12-12T12:30:00.000Z'), (10, 7, '2026-12-12T12:40:00.000Z'),
  (1, 8, '2026-12-12T14:50:00.000Z'), (2, 8, '2026-12-12T14:55:00.000Z'), (5, 8, '2026-12-12T15:10:00.000Z'),
  (4, 9, '2026-12-12T16:30:00.000Z'),
  (1, 10, '2026-12-12T21:20:00.000Z'), (4, 10, '2026-12-12T21:25:00.000Z'),
  (3, 11, '2026-12-13T11:20:00.000Z'),
  (1, 12, '2026-12-13T13:40:00.000Z'), (3, 12, '2026-12-13T13:45:00.000Z'), (6, 12, '2026-12-13T14:10:00.000Z'),
  (6, 13, '2026-12-13T19:05:00.000Z'), (10, 13, '2026-12-13T19:15:00.000Z'),
  (1, 14, '2026-12-13T20:20:00.000Z'), (7, 14, '2026-12-13T20:25:00.000Z'), (9, 14, '2026-12-13T20:35:00.000Z'),
  (8, 15, '2026-12-14T09:00:00.000Z'),
  (3, 16, '2026-12-14T15:40:00.000Z'), (10, 16, '2026-12-14T15:45:00.000Z'), (1, 16, '2026-12-14T16:00:00.000Z'),
  (5, 17, '2026-12-14T17:10:00.000Z'), (1, 17, '2026-12-14T17:15:00.000Z'),
  (2, 18, '2026-12-14T22:45:00.000Z'), (7, 18, '2026-12-14T22:50:00.000Z'), (5, 18, '2026-12-14T23:05:00.000Z'),
  (9, 19, '2026-12-15T10:30:00.000Z'), (4, 19, '2026-12-15T10:35:00.000Z'),
  (1, 20, '2026-12-15T15:00:00.000Z'),
  (3, 21, '2026-12-15T16:40:00.000Z'), (6, 21, '2026-12-15T16:45:00.000Z'),
  (7, 22, '2026-12-15T20:20:00.000Z'),
  (1, 23, '2026-12-16T09:30:00.000Z'), (2, 23, '2026-12-16T09:35:00.000Z'),
  (2, 24, '2026-12-16T18:05:00.000Z'), (3, 24, '2026-12-16T18:06:00.000Z'), (10, 24, '2026-12-16T18:07:00.000Z'), (9, 24, '2026-12-16T18:08:00.000Z');

-- Milestone 2 demo rows (schema only; APIs land in later PRs) -----------------

-- Quote of Jamal's JWT post (post 14), plus an edited original marked edited_at.
INSERT INTO posts (id, author_id, body, quote_of_post_id, edited_at, created_at, updated_at) VALUES
  (25, 2,  'Quoting this because every CS lab needs it on the wall. #security #jwt', 14, NULL, '2026-12-16T19:00:00.000Z', '2026-12-16T19:00:00.000Z');

UPDATE posts
SET body = 'Finally got foreign keys working in SQLite. Reminder: PRAGMA foreign_keys = ON, every connection! #sqlite',
    edited_at = '2026-12-10T14:30:00.000Z',
    updated_at = '2026-12-10T14:30:00.000Z'
WHERE id = 1;

INSERT INTO hashtags (id, tag, created_at) VALUES
  (1, 'sqlite',     '2026-12-10T14:00:00.000Z'),
  (2, 'security',   '2026-12-11T09:00:00.000Z'),
  (3, 'jwt',        '2026-12-13T20:00:00.000Z'),
  (4, 'typescript', '2026-12-13T11:00:00.000Z'),
  (5, 'sql',        '2026-12-14T22:00:00.000Z'),
  (6, 'datascience','2026-12-16T10:00:00.000Z'),
  (7, 'ranking',    '2026-12-16T12:00:00.000Z'),
  (8, 'feeds',      '2026-12-16T12:00:00.000Z');

-- Ranking demo posts (recent; different engagement so For You order ≠ chrono)
INSERT INTO posts (id, author_id, body, created_at, updated_at) VALUES
  (26, 3,  'Quiet note about CSS grids. Almost nobody engages with this. #feeds', '2026-12-16T22:00:00.000Z', '2026-12-16T22:00:00.000Z'),
  (27, 4,  'Hot take: affinity + time decay beats pure chrono. #ranking #feeds #datascience', '2026-12-16T20:00:00.000Z', '2026-12-16T20:00:00.000Z'),
  (28, 5,  'Deep dive: post_stats_lifetime likes/reposts/replies/views/dwell for scoring. #ranking #sql #sqlite', '2026-12-16T18:30:00.000Z', '2026-12-16T18:30:00.000Z'),
  (29, 7,  'Fresh but lonely: brand new post with zero engagement. #feeds', '2026-12-16T23:30:00.000Z', '2026-12-16T23:30:00.000Z'),
  (30, 8,  'Datascience notebook tips that anton_v will love after liking tagged posts. #datascience #sql', '2026-12-16T19:00:00.000Z', '2026-12-16T19:00:00.000Z');

INSERT INTO post_hashtags (post_id, hashtag_id) VALUES
  (1, 1), (8, 1), (17, 1), (18, 5),
  (4, 2), (14, 2), (14, 3), (23, 2), (25, 2), (25, 3),
  (11, 4),
  (26, 8), (27, 7), (27, 8), (27, 6), (28, 7), (28, 5), (28, 1),
  (29, 8), (30, 6), (30, 5);

-- Heavy engagement on ranking demo posts (27/28/30) so score ≠ chronological order
INSERT INTO likes (user_id, post_id, created_at) VALUES
  (2, 27, '2026-12-16T20:10:00.000Z'), (3, 27, '2026-12-16T20:11:00.000Z'),
  (5, 27, '2026-12-16T20:12:00.000Z'), (6, 27, '2026-12-16T20:13:00.000Z'),
  (7, 27, '2026-12-16T20:14:00.000Z'), (8, 27, '2026-12-16T20:15:00.000Z'),
  (9, 27, '2026-12-16T20:16:00.000Z'), (10, 27, '2026-12-16T20:17:00.000Z'),
  (2, 28, '2026-12-16T18:40:00.000Z'), (3, 28, '2026-12-16T18:41:00.000Z'),
  (4, 28, '2026-12-16T18:42:00.000Z'), (6, 28, '2026-12-16T18:43:00.000Z'),
  (7, 28, '2026-12-16T18:44:00.000Z'), (9, 28, '2026-12-16T18:45:00.000Z'),
  (2, 30, '2026-12-16T19:10:00.000Z'), (3, 30, '2026-12-16T19:11:00.000Z'),
  (4, 30, '2026-12-16T19:12:00.000Z'), (5, 30, '2026-12-16T19:13:00.000Z'),
  (6, 30, '2026-12-16T19:14:00.000Z'),
  (1, 27, '2026-12-16T20:20:00.000Z'), (1, 28, '2026-12-16T18:50:00.000Z'),
  (1, 30, '2026-12-16T19:20:00.000Z');

INSERT INTO reposts (user_id, post_id, created_at) VALUES
  (2, 27, '2026-12-16T20:30:00.000Z'),
  (6, 28, '2026-12-16T19:00:00.000Z'),
  (9, 30, '2026-12-16T19:30:00.000Z');

INSERT INTO comments (id, post_id, author_id, parent_comment_id, body, created_at, updated_at) VALUES
  (29, 27, 2, NULL, 'This is why ranked feeds exist.', '2026-12-16T20:25:00.000Z', '2026-12-16T20:25:00.000Z'),
  (30, 28, 1, NULL, 'Lifetimeing the dwell term next.', '2026-12-16T18:55:00.000Z', '2026-12-16T18:55:00.000Z'),
  (31, 30, 1, NULL, 'Bookmarking for the affinity lesson.', '2026-12-16T19:25:00.000Z', '2026-12-16T19:25:00.000Z');

-- Synthetic view/dwell rollups so ranked scoring has view + dwell signals
INSERT INTO post_stats_lifetime (post_id, views, unique_viewers, total_dwell_ms, avg_dwell_ms, likes, reposts, replies, updated_at) VALUES
  (26, 2,  2,  800,   400,  0, 0, 0, '2026-12-16T22:05:00.000Z'),
  (27, 40, 25, 120000, 3000, 9, 1, 1, '2026-12-16T20:35:00.000Z'),
  (28, 55, 30, 180000, 3272, 7, 1, 1, '2026-12-16T19:05:00.000Z'),
  (29, 1,  1,  200,   200,  0, 0, 0, '2026-12-16T23:35:00.000Z'),
  (30, 28, 18, 90000,  3214, 6, 1, 1, '2026-12-16T19:35:00.000Z');

INSERT INTO mentions (mentioned_user_id, post_id, comment_id, created_at) VALUES
  (5, 25, NULL, '2026-12-16T19:00:00.000Z'),
  (1, NULL, 25, '2026-12-16T09:40:00.000Z');

INSERT INTO reposts (user_id, post_id, created_at) VALUES
  (3, 14, '2026-12-13T21:00:00.000Z'),
  (7, 1,  '2026-12-10T16:00:00.000Z'),
  (10, 18, '2026-12-15T08:00:00.000Z');

INSERT INTO bookmarks (user_id, post_id, created_at) VALUES
  (1, 4,  '2026-12-11T12:00:00.000Z'),
  (1, 14, '2026-12-13T21:30:00.000Z'),
  (2, 1,  '2026-12-10T15:00:00.000Z'),
  (9, 11, '2026-12-13T12:00:00.000Z');

INSERT INTO notifications (user_id, actor_id, type, post_id, comment_id, read_at, created_at) VALUES
  (1, 2,  'like',    1,    NULL, NULL,                   '2026-12-10T14:05:00.000Z'),
  (1, 7,  'comment', 1,    1,    '2026-12-10T15:00:00.000Z', '2026-12-10T14:10:00.000Z'),
  (1, 2,  'follow',  NULL, NULL, NULL,                   '2026-12-06T11:00:00.000Z'),
  (5, 2,  'quote',   25,   NULL, NULL,                   '2026-12-16T19:00:00.000Z'),
  (5, 3,  'repost',  14,   NULL, NULL,                   '2026-12-13T21:00:00.000Z'),
  (1, 2,  'mention', NULL, 25,   NULL,                   '2026-12-16T09:40:00.000Z');

INSERT INTO conversations (id, user_a_id, user_b_id, created_at, updated_at) VALUES
  (1, 1, 2, '2026-12-15T18:00:00.000Z', '2026-12-15T18:12:00.000Z');

INSERT INTO messages (id, conversation_id, sender_id, body, read_at, created_at) VALUES
  (1, 1, 1, 'Hey Maya — want to pair on the FTS5 search lesson tomorrow?', '2026-12-15T18:05:00.000Z', '2026-12-15T18:00:00.000Z'),
  (2, 1, 2, 'Yes! I can bring the hashtag trending query too.',           '2026-12-15T18:12:00.000Z', '2026-12-15T18:05:00.000Z'),
  (3, 1, 1, 'Perfect. I will sketch the keyset cursor notes.',            NULL,                         '2026-12-15T18:12:00.000Z');

INSERT INTO notifications (user_id, actor_id, type, post_id, comment_id, read_at, created_at) VALUES
  (2, 1, 'message', NULL, NULL, '2026-12-15T18:05:00.000Z', '2026-12-15T18:00:00.000Z'),
  (1, 2, 'message', NULL, NULL, '2026-12-15T18:12:00.000Z', '2026-12-15T18:05:00.000Z');

INSERT INTO blocks (blocker_id, blocked_id, created_at) VALUES
  (9, 10, '2026-12-14T10:00:00.000Z');

INSERT INTO mutes (muter_id, muted_id, created_at) VALUES
  (6, 3, '2026-12-14T11:00:00.000Z');

INSERT INTO reports (reporter_id, reported_user_id, post_id, comment_id, reason, created_at) VALUES
  (4, NULL, 13, NULL, 'Spammy engagement bait — keeping for moderation demo.', '2026-12-13T19:30:00.000Z');

COMMIT;
