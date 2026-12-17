/**
 * pipeline_runs observability helpers + insights health payload.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

let dir: string
let closeDb: () => void
let getDb: typeof import('../../lib/db').getDb
let beginPipelineRun: typeof import('../../lib/pipeline-runs').beginPipelineRun
let finishPipelineRun: typeof import('../../lib/pipeline-runs').finishPipelineRun
let getPipelineHealth: typeof import('../../lib/pipeline-runs').getPipelineHealth
let getInsights: typeof import('../../lib/insights').getInsights

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-media-pruns-'))
  process.env.DATABASE_PATH = path.join(dir, 't.db')
  const db = await import('../../lib/db')
  closeDb = db.closeDb
  closeDb()
  getDb = db.getDb
  getDb()
  const pr = await import('../../lib/pipeline-runs')
  beginPipelineRun = pr.beginPipelineRun
  finishPipelineRun = pr.finishPipelineRun
  getPipelineHealth = pr.getPipelineHealth
  const ins = await import('../../lib/insights')
  getInsights = ins.getInsights
})

afterAll(() => {
  closeDb?.()
  if (dir) fs.rmSync(dir, { recursive: true, force: true })
})

describe('pipeline_runs', () => {
  it('records success runs and surfaces them in health + insights', () => {
    const db = getDb()
    const handle = beginPipelineRun(db, {
      job_name: 'etl_views',
      asset_key: 'views_etl',
      meta: { test: true },
    })
    finishPipelineRun(db, handle, {
      status: 'success',
      rows_in: 12,
      rows_out: 3,
      freshness_watermark: '2026-12-17T08:00:00.000Z',
    })

    const { health } = getPipelineHealth({ limit: 10 })
    expect(health.success_count_24h).toBeGreaterThanOrEqual(1)
    expect(health.recent[0]!.job_name).toBe('etl_views')
    expect(health.recent[0]!.status).toBe('success')
    expect(health.recent[0]!.rows_in).toBe(12)
    expect(health.by_job.some((j) => j.job_name === 'etl_views' && j.last_status === 'success')).toBe(
      true,
    )

    const insights = getInsights()
    expect(insights.pipeline_health.recent.length).toBeGreaterThan(0)
    expect(insights.trace.some((t) => t.label.includes('Pipeline'))).toBe(true)
  })

  it('records failed runs with truncated error', () => {
    const db = getDb()
    const handle = beginPipelineRun(db, { job_name: 'dq_views', asset_key: 'views_dq' })
    finishPipelineRun(db, handle, {
      status: 'failed',
      error: 'nulls_raw:1',
    })
    const { health } = getPipelineHealth()
    expect(health.failed_count_24h).toBeGreaterThanOrEqual(1)
    const failed = health.recent.find((r) => r.id === handle.id)
    expect(failed?.status).toBe('failed')
    expect(failed?.error).toBe('nulls_raw:1')
  })
})
