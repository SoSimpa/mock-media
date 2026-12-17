/**
 * Milestone 2.5: view event validation, idempotent ingest, ETL, DQ.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

type DbModule = typeof import('../../lib/db')
type AnalyticsModule = typeof import('../../lib/analytics')
type EtlModule = typeof import('../../lib/etl-views')
type DqModule = typeof import('../../lib/dq-views')
type ViewEventInput = import('../../lib/analytics').ViewEventInput

let db: DbModule
let analytics: AnalyticsModule
let etl: EtlModule
let dq: DqModule
let dir: string

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-media-va-'))
  process.env.DATABASE_PATH = path.join(dir, 't.db')
  db = await import('../../lib/db')
  analytics = await import('../../lib/analytics')
  etl = await import('../../lib/etl-views')
  dq = await import('../../lib/dq-views')
  db.closeDb()
  db.getDb()
})

afterAll(() => {
  db?.closeDb()
  if (dir) fs.rmSync(dir, { recursive: true, force: true })
})

function validEvent(over: Partial<ViewEventInput> = {}): ViewEventInput {
  return {
    event_id: 'e_test_' + Math.random().toString(36).slice(2, 12),
    post_id: 1,
    session_id: 'sess_abcdefgh',
    surface: 'post',
    started_at: '2026-12-10T12:00:00.000Z',
    dwell_ms: 2500,
    ...over,
  }
}

describe('view event validation', () => {
  it('accepts a well-formed event', () => {
    const e = analytics.validateViewEvent(validEvent(), 0)
    expect(e.post_id).toBe(1)
    expect(e.dwell_ms).toBe(2500)
  })

  it('rejects bad event_id, surface, dwell, and client viewer_id', () => {
    expect(() => analytics.validateViewEvent(validEvent({ event_id: 'short' }), 0)).toThrow(/event_id/)
    expect(() => analytics.validateViewEvent({ ...validEvent(), surface: 'home' as 'feed' }, 0)).toThrow(/surface/)
    expect(() => analytics.validateViewEvent(validEvent({ dwell_ms: -1 }), 0)).toThrow(/dwell_ms/)
    expect(() => analytics.validateViewEvent(validEvent({ dwell_ms: 400_000 }), 0)).toThrow(/dwell_ms/)
    expect(() =>
      analytics.validateViewEvent({ ...validEvent(), viewer_id: 1 } as unknown as ViewEventInput, 0),
    ).toThrow(/viewer_id/)
  })

  it('rejects oversized batches', () => {
    const events = Array.from({ length: analytics.MAX_EVENTS_PER_BATCH + 1 }, (_, i) =>
      validEvent({ event_id: 'e_batch_' + String(i).padStart(8, '0') }),
    )
    expect(() =>
      analytics.validateEventBatch({ schema_version: analytics.EVENTS_SCHEMA_VERSION, events }),
    ).toThrow(/At most/)
  })

  it('requires schema_version and soft-rejects bad events into rejects[]', () => {
    expect(() => analytics.validateEventBatch({ events: [validEvent()] })).toThrow(/schema_version/)
    expect(() =>
      analytics.validateEventBatch({ schema_version: 99, events: [validEvent()] }),
    ).toThrow(/Unsupported schema_version/)

    const batch = analytics.validateEventBatch({
      schema_version: analytics.EVENTS_SCHEMA_VERSION,
      events: [validEvent(), { ...validEvent(), event_id: 'short' }, validEvent()],
    })
    expect(batch.events).toHaveLength(2)
    expect(batch.rejects).toHaveLength(1)
    expect(batch.rejects[0]!.reason).toMatch(/event_id/)
    expect(batch.batch_id).toMatch(/^b_/)
  })

  it('writes contract rejects to dead-letter and counts them', () => {
    const batch = analytics.validateEventBatch({
      schema_version: analytics.EVENTS_SCHEMA_VERSION,
      events: [{ ...validEvent(), surface: 'home' as 'feed' }],
    })
    expect(batch.events).toHaveLength(0)
    expect(batch.rejects).toHaveLength(1)
    const n = analytics.writeEventDeadLetters(batch.rejects, {
      schema_version: batch.schema_version,
      batch_id: batch.batch_id,
    })
    expect(n).toBe(1)
    expect(analytics.countContractRejects24h()).toBeGreaterThanOrEqual(1)
    const row = db
      .getDb()
      .prepare('SELECT reason, batch_id FROM analytics_event_dead_letters ORDER BY id DESC LIMIT 1')
      .get() as { reason: string; batch_id: string }
    expect(row.reason).toMatch(/surface/)
    expect(row.batch_id).toBe(batch.batch_id)
  })
})

describe('ingest idempotency', () => {
  it('INSERT OR IGNORE dedupes on event_id and binds viewer from session', () => {
    const ev = validEvent({ event_id: 'e_dedupe_unique_01' })
    const first = analytics.ingestViewEvents([ev], 2)
    expect(first.accepted).toBe(1)
    expect(first.duplicates).toBe(0)
    const second = analytics.ingestViewEvents([ev], 9)
    expect(second.accepted).toBe(0)
    expect(second.duplicates).toBe(1)
    const row = db.getDb().prepare('SELECT viewer_id FROM view_events WHERE event_id = ?').get(ev.event_id) as {
      viewer_id: number
    }
    // First insert wins — second attempt does not overwrite viewer_id.
    expect(row.viewer_id).toBe(2)
  })

  it('skips missing posts without throwing', () => {
    const r = analytics.ingestViewEvents([validEvent({ event_id: 'e_missing_post_01', post_id: 999999 })], null)
    expect(r.accepted).toBe(0)
    expect(r.rejected_missing_post).toBe(1)
  })
})

describe('ETL idempotency + watermark', () => {
  it('incremental ETL then identical re-run; rebuild recomputes', () => {
    const conn = db.getDb()
    conn.prepare('DELETE FROM view_events').run()
    conn.prepare('DELETE FROM post_stats_daily').run()
    conn.prepare('DELETE FROM post_stats_lifetime').run()
    conn.prepare("DELETE FROM etl_watermarks WHERE pipeline = 'views'").run()

    const batch = [
      validEvent({ event_id: 'e_etl_a1', post_id: 1, started_at: '2026-12-01T10:00:00.000Z', dwell_ms: 1000 }),
      validEvent({
        event_id: 'e_etl_a2',
        post_id: 1,
        started_at: '2026-12-01T11:00:00.000Z',
        dwell_ms: 3000,
        session_id: 'sess_other___',
      }),
      validEvent({ event_id: 'e_etl_b1', post_id: 2, started_at: '2026-12-02T09:00:00.000Z', dwell_ms: 5000 }),
    ]
    analytics.ingestViewEvents(batch, 1)

    const first = etl.runViewsEtl(conn)
    expect(first.processed_events).toBe(3)
    expect(first.dirty_posts).toBe(2)

    const life1 = conn.prepare('SELECT views, unique_viewers, total_dwell_ms FROM post_stats_lifetime WHERE post_id = 1').get() as {
      views: number
      unique_viewers: number
      total_dwell_ms: number
    }
    expect(life1.views).toBe(2)
    expect(life1.total_dwell_ms).toBe(4000)
    expect(life1.unique_viewers).toBeGreaterThanOrEqual(1)

    const second = etl.runViewsEtl(conn)
    expect(second.processed_events).toBe(0)
    const life2 = conn.prepare('SELECT views FROM post_stats_lifetime WHERE post_id = 1').get() as { views: number }
    expect(life2.views).toBe(2)

    // New event advances watermark.
    analytics.ingestViewEvents(
      [validEvent({ event_id: 'e_etl_a3', post_id: 1, started_at: '2026-12-01T12:00:00.000Z', dwell_ms: 2000 })],
      1,
    )
    const third = etl.runViewsEtl(conn)
    expect(third.processed_events).toBe(1)
    const life3 = conn.prepare('SELECT views, total_dwell_ms FROM post_stats_lifetime WHERE post_id = 1').get() as {
      views: number
      total_dwell_ms: number
    }
    expect(life3.views).toBe(3)
    expect(life3.total_dwell_ms).toBe(6000)

    const rebuilt = etl.runViewsEtl(conn, { rebuild: true })
    expect(rebuilt.rebuilt).toBe(true)
    expect(rebuilt.processed_events).toBe(4)
    const life4 = conn.prepare('SELECT views FROM post_stats_lifetime WHERE post_id = 1').get() as { views: number }
    expect(life4.views).toBe(3)
  })
})

describe('DQ checks', () => {
  it('passes on consistent rollups and fails on drift', () => {
    const conn = db.getDb()
    const ok = dq.runViewsDq(conn)
    expect(ok.ok).toBe(true)

    // Force drift.
    conn.prepare('UPDATE post_stats_lifetime SET views = views + 99 WHERE post_id = 1').run()
    const bad = dq.runViewsDq(conn)
    expect(bad.ok).toBe(false)
    expect(bad.failures.some((f) => f.check === 'rollup_vs_raw_lifetime')).toBe(true)

    // Repair via rebuild.
    etl.runViewsEtl(conn, { rebuild: true })
    expect(dq.runViewsDq(conn).ok).toBe(true)
  })
})

describe('author analytics privacy', () => {
  it('forbids non-authors and returns aggregates without viewer identities', () => {
    const author = (db.getDb().prepare('SELECT author_id FROM posts WHERE id = 1').get() as { author_id: number })
      .author_id
    const forbidden = analytics.getPostAnalyticsForAuthor(1, author === 1 ? 2 : 1)
    expect(forbidden.status).toBe('forbidden')

    const ok = analytics.getPostAnalyticsForAuthor(1, author)
    expect(ok.status).toBe('ok')
    expect(ok.lifetime).toBeTruthy()
    // Response payload has aggregates only — no per-viewer identity rows.
    expect(ok.lifetime).not.toHaveProperty('viewers')
    expect(JSON.stringify(ok.lifetime)).not.toMatch(/"viewer_id"/)
    expect(ok.days.every((d) => !('viewer_id' in d))).toBe(true)
    expect(ok.trace.every((t) => !JSON.stringify(t.rows).includes('"viewer_id"'))).toBe(true)
  })

  it('exposes view_count on PostView from lifetime rollup', () => {
    const { post } = db.getPost(1, null)
    expect(post).toBeTruthy()
    expect(typeof post!.view_count).toBe('number')
    expect(post!.view_count).toBeGreaterThanOrEqual(3)
  })
})
