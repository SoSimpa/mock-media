/**
 * Warehouse export: idempotent rebuild + SQLite reconciliation.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const REPO = path.resolve(__dirname, '../..')

let dir: string
let dbPath: string
let whRoot: string
let closeDb: () => void
let getDb: typeof import('../../lib/db').getDb
let ingestViewEvents: typeof import('../../lib/analytics').ingestViewEvents
let runViewsEtl: typeof import('../../lib/etl-views').runViewsEtl
let buildWarehouse: typeof import('../../lib/warehouse/build').buildWarehouse
let assertWarehouseReconciles: typeof import('../../lib/warehouse/build').assertWarehouseReconciles

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-media-wh-'))
  dbPath = path.join(dir, 't.db')
  whRoot = path.join(dir, 'warehouse')
  fs.mkdirSync(path.join(whRoot, 'models'), { recursive: true })
  fs.copyFileSync(
    path.join(REPO, 'warehouse', 'models', '00_schema.sql'),
    path.join(whRoot, 'models', '00_schema.sql'),
  )

  process.env.DATABASE_PATH = dbPath
  process.env.WAREHOUSE_ROOT = whRoot

  const dbMod = await import('../../lib/db')
  closeDb = dbMod.closeDb
  getDb = dbMod.getDb
  closeDb()
  getDb()

  const analytics = await import('../../lib/analytics')
  ingestViewEvents = analytics.ingestViewEvents
  const etl = await import('../../lib/etl-views')
  runViewsEtl = etl.runViewsEtl

  ingestViewEvents(
    [
      {
        event_id: 'e_wh_seed_0001',
        post_id: 1,
        session_id: 'sess_warehouse1',
        surface: 'post',
        started_at: '2026-12-05T10:00:00.000Z',
        dwell_ms: 2000,
      },
      {
        event_id: 'e_wh_seed_0002',
        post_id: 1,
        session_id: 'sess_warehouse2',
        surface: 'feed',
        started_at: '2026-12-05T11:00:00.000Z',
        dwell_ms: 4000,
      },
    ],
    2,
  )
  runViewsEtl(getDb())

  const wh = await import('../../lib/warehouse/build')
  buildWarehouse = wh.buildWarehouse
  assertWarehouseReconciles = wh.assertWarehouseReconciles
})

afterAll(() => {
  closeDb?.()
  delete process.env.WAREHOUSE_ROOT
  if (dir) fs.rmSync(dir, { recursive: true, force: true })
})

describe('warehouse build', () => {
  it('full rebuild reconciles to SQLite and re-run is idempotent', async () => {
    const { first, second } = await assertWarehouseReconciles(dbPath)
    expect(first.engine).toBe('duckdb')
    expect(first.rows.dim_user).toBeGreaterThanOrEqual(10)
    expect(first.rows.dim_post).toBeGreaterThanOrEqual(1)
    expect(first.rows.fact_post_views).toBeGreaterThanOrEqual(2)
    expect(second.rows.fact_post_views).toBe(first.rows.fact_post_views)
    expect(fs.existsSync(path.join(whRoot, 'out', 'fact_post_views.parquet'))).toBe(true)
    expect(fs.existsSync(path.join(whRoot, 'mock_media.duckdb'))).toBe(true)
    expect(first.reconciliation.every((r) => r.ok)).toBe(true)
  }, 60_000)

  it('incremental load is idempotent when no new events', async () => {
    const a = await buildWarehouse({ sqlitePath: dbPath, fullRebuild: false })
    const b = await buildWarehouse({ sqlitePath: dbPath, fullRebuild: false })
    expect(b.rows.fact_post_views).toBe(a.rows.fact_post_views)
  }, 60_000)
})
