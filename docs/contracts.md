# Analytics event contracts

`POST /api/analytics/events` is versioned so clients and ingest can evolve without silent breakage.

## Current version

**`schema_version: 1`** (constant `EVENTS_SCHEMA_VERSION` in `lib/analytics.ts`).

Required batch shape:

| Field | Rule |
|---|---|
| `schema_version` | integer, must be `1` |
| `events` | non-empty array, ≤ 50 items |
| each event | `event_id`, `post_id`, `session_id`, `surface`, `started_at`, `dwell_ms` (see `db/API.md`) |

`viewer_id` / `user_id` in the JSON body are always rejected (identity comes from the cookie only).

## Dead-letter

Soft rejects (bad event shape) and batch-level poison pills (missing/unsupported version, empty/oversized batch) land in SQLite **`analytics_event_dead_letters`**:

- `schema_version`, `reason`, `event_json` (truncated), `batch_id`, `created_at`

Migration: `db/migrations/007_analytics_contracts.sql`.

## Observability

`GET /api/insights` → `pipeline_health.contract_rejects_24h` counts dead-letter rows from the last 24 hours. The Pipeline health panel on `/insights` shows the counter next to run success/fail totals.

## Client

`components/view-tracker.tsx` and `lib/ui-api.ts` `postViewEvents` always send `schema_version: 1`.
