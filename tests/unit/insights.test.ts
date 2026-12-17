/**
 * Engagement insights: DAU/WAU/MAU, retention, funnel shape.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

let dir: string
let closeDb: () => void
let getInsights: typeof import('../../lib/insights').getInsights

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-media-ins-'))
  process.env.DATABASE_PATH = path.join(dir, 't.db')
  const db = await import('../../lib/db')
  closeDb = db.closeDb
  closeDb()
  db.getDb()
  const ins = await import('../../lib/insights')
  getInsights = ins.getInsights
})

afterAll(() => {
  closeDb?.()
  if (dir) fs.rmSync(dir, { recursive: true, force: true })
})

describe('insights metrics', () => {
  it('returns funnel steps and stickiness with traces', () => {
    const r = getInsights({ lookbackDays: 60, maxWeeks: 6 })
    expect(r.funnel.map((f) => f.step)).toEqual([
      'signup',
      'first_post',
      'first_like_received',
      'first_follower',
    ])
    expect(r.funnel[0]!.users).toBeGreaterThanOrEqual(10)
    expect(r.funnel[1]!.users).toBeGreaterThan(0)
    expect(r.funnel[1]!.conversion_from_prev).toBeGreaterThan(0)
    expect(r.pipeline_health).toBeDefined()
    expect(Array.isArray(r.pipeline_health.recent)).toBe(true)
    expect(r.trace.length).toBeGreaterThanOrEqual(5)
    expect(r.trace[0]!.sql).toMatch(/activity/i)
    expect(r.trace.some((t) => /pipeline_runs/i.test(t.sql))).toBe(true)
    // Stickiness ratios in [0,1] when present
    for (const s of r.stickiness) {
      if (s.stickiness_dau_mau != null) {
        expect(s.stickiness_dau_mau).toBeGreaterThanOrEqual(0)
        expect(s.stickiness_dau_mau).toBeLessThanOrEqual(1)
      }
      expect(s.dau).toBeLessThanOrEqual(s.wau)
      expect(s.wau).toBeLessThanOrEqual(s.mau)
    }
  })

  it('retention cells have rates in [0,1]', () => {
    const r = getInsights({ maxWeeks: 4 })
    for (const c of r.retention) {
      expect(c.retention_rate).toBeGreaterThanOrEqual(0)
      expect(c.retention_rate).toBeLessThanOrEqual(1)
      expect(c.active_users).toBeLessThanOrEqual(c.cohort_size)
    }
  })
})
