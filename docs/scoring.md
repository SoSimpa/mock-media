# Ranked For You — scoring

Educational walkthrough of how Mock Media ranks the **For You** tab. Following stays chronological (keyset on `created_at, id`).

## Signals

| Signal | Source | Role |
|--------|--------|------|
| likes / reposts / replies | `post_stats_lifetime` (synced from junction tables) | Engagement |
| views / dwell | `post_stats_lifetime` (from `etl:views`) | Attention |
| following | `follows` | Graph boost |
| affinity | `user_interest` × post hashtags | Personalization |
| seen | `view_events` for the viewer | Soft downrank |
| own / blocked / muted | filters | Hard exclude |

## Formula (default weights)

```
score =
  w_like    * ln(1 + likes)
+ w_repost  * ln(1 + reposts)
+ w_reply   * ln(1 + replies)
+ w_view    * ln(1 + views)
+ w_dwell   * ln(1 + total_dwell_ms / 1000)
+ (following ? w_following : 0)
+ w_affinity * max(user_interest.score on post hashtags)
− w_decay * hours_since_created
− (seen ? w_seen : 0)
```

Defaults live in `lib/ranking-config.ts` (`DEFAULT_RANKING_WEIGHTS`). Unit tests assert ordering via `scorePost()` in `lib/ranking.ts`.

## Pipeline

1. **Feature SQL** — `RANKED_FEATURES_SQL` (or trending window on cold start) pulls candidates excluding own / blocked / muted.
2. **Score in TS** — same formula as tests; Under the Hood also shows the conceptual ranking SQL.
3. **Diversity** — at most `maxPerAuthor` posts per author in the snapshot.
4. **Exploration** — a fraction of slots come from lower-ranked candidates.
5. **Snapshot** — rows land in `ranked_feed_snapshots` / `ranked_feed_items`. Load-more cursor is `r|<snapshot_id>|<position>` so order stays stable.

Cold start (no follows and no `user_interest` rows, or logged out) uses a time-windowed trending feature query instead of personalized affinity.

## Hashtags

- Parsed on create/edit (`parseHashtags`: lowercase, `[a-z0-9_]`, max 10 per post) → `hashtags` + `post_hashtags`.
- Trending is **time-windowed** (default 168h) and **recent-weighted** (≤24h ×4, ≤72h ×2, else ×1).
- Tag pages: `/tags/[tag]` (legacy `/hashtag/[tag]` redirects).

## Interest ETL

`rebuildUserInterests()` aggregates likes / reposts / comments on tagged posts (excluding own) into `user_interest`. Runs after seed/migrations and incrementally on like / repost / comment.

```bash
npm run etl:interest
```

## UI

- For You cards: **Why am I seeing this?** → score + component breakdown.
- Under the Hood on `/feed`: feature SQL + ranking weights / snapshot rows.
