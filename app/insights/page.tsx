'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { getApi } from '@/lib/ui-api'
import { useApp, useHoodContent } from '@/components/providers'
import type { QueryTrace } from '@/lib/ui-types'

interface PipelineHealth {
  recent: {
    id: string
    job_name: string
    asset_key: string | null
    started_at: string
    ended_at: string | null
    duration_ms: number | null
    rows_in: number | null
    rows_out: number | null
    freshness_watermark: string | null
    status: 'running' | 'success' | 'failed'
    error: string | null
  }[]
  by_job: {
    job_name: string
    last_status: 'running' | 'success' | 'failed' | null
    last_started_at: string | null
    last_ended_at: string | null
    last_duration_ms: number | null
    last_freshness_watermark: string | null
    last_error: string | null
    success_count_24h: number
    failed_count_24h: number
  }[]
  running_count: number
  failed_count_24h: number
  success_count_24h: number
  contract_rejects_24h: number
}

interface InsightsPayload {
  dau_series: { day: string; dau: number }[]
  stickiness: {
    day: string
    dau: number
    wau: number
    mau: number
    stickiness_dau_mau: number | null
  }[]
  retention: {
    cohort_week: string
    week_offset: number
    cohort_size: number
    active_users: number
    retention_rate: number
  }[]
  funnel: { step: string; users: number; conversion_from_prev: number | null }[]
  pipeline_health: PipelineHealth
}

function pct(n: number | null | undefined) {
  if (n == null || !Number.isFinite(n)) return '—'
  return (n * 100).toFixed(1) + '%'
}

function fmtMs(ms: number | null | undefined) {
  if (ms == null) return '—'
  if (ms < 1000) return `${ms}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

function shortIso(iso: string | null | undefined) {
  if (!iso) return '—'
  return iso.replace('T', ' ').replace(/\.\d{3}Z$/, 'Z').slice(0, 19)
}

export default function InsightsPage() {
  const { user, authReady, setActionTraces, setHoodOpen } = useApp()
  const [data, setData] = useState<InsightsPayload | null>(null)
  const [traces, setTraces] = useState<QueryTrace[]>([])
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!user) return
    try {
      const r = await getApi().getInsights()
      setData(r)
      setTraces(r.trace)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load insights')
    }
  }, [user])

  useEffect(() => {
    if (!authReady || !user) return
    const t = setTimeout(() => void load(), 0)
    return () => clearTimeout(t)
  }, [authReady, user, load])

  useHoodContent({ page: 'Engagement insights', traces }, [traces])

  if (!authReady) return null
  if (!user) {
    return (
      <p className="mx-auto max-w-2xl text-sm text-muted">
        <Link href="/login" className="text-[#18453B] hover:underline">
          Log in
        </Link>{' '}
        to view engagement insights.
      </p>
    )
  }

  const latest = data?.stickiness[data.stickiness.length - 1]
  const health = data?.pipeline_health

  return (
    <div className="mx-auto max-w-3xl space-y-6" data-testid="insights-page">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Engagement insights</h1>
          <p className="mt-1 text-sm text-muted">
            DAU/WAU/MAU, signup retention, activation funnel, and pipeline health from SQLite. SQL in
            Under the Hood.
          </p>
        </div>
        <button
          type="button"
          className="rounded-xl border border-border px-3 py-1.5 text-sm text-[#18453B] hover:bg-surface-muted dark:text-emerald-400"
          onClick={() => {
            setActionTraces(traces)
            setHoodOpen(true)
          }}
        >
          Under the Hood
        </button>
      </div>

      {error && <p className="text-sm text-rose-600">{error}</p>}

      {latest && (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="insights-kpis">
          <Kpi label="DAU" value={String(latest.dau)} />
          <Kpi label="WAU" value={String(latest.wau)} />
          <Kpi label="MAU" value={String(latest.mau)} />
          <Kpi label="Stickiness" value={pct(latest.stickiness_dau_mau)} />
        </dl>
      )}

      <section
        className="rounded-2xl border border-border bg-surface p-4 shadow-sm"
        data-testid="pipeline-health"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold">Pipeline health</h2>
          {health && (
            <p className="text-xs text-muted" data-testid="pipeline-health-summary">
              24h: {health.success_count_24h} ok · {health.failed_count_24h} failed
              {health.running_count > 0 ? ` · ${health.running_count} running` : ''}
              {' · '}
              <span data-testid="contract-rejects-24h">
                {health.contract_rejects_24h} contract rejects
              </span>
            </p>
          )}
        </div>
        <p className="mt-1 text-xs text-muted">
          Rows written by each CLI step and Dagster asset into <code>pipeline_runs</code> (run id,
          duration, rows in/out, freshness watermark, status).
        </p>

        {(health?.by_job.length ?? 0) === 0 ? (
          <p className="mt-3 text-sm text-muted" data-testid="pipeline-health-empty">
            No pipeline runs yet — try <code>npm run etl:views</code> or materialize the Dagster
            graph.
          </p>
        ) : (
          <>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs" data-testid="pipeline-health-jobs">
                <thead className="text-muted">
                  <tr>
                    <th className="py-1 pr-2">Job</th>
                    <th className="py-1 pr-2">Last</th>
                    <th className="py-1 pr-2">Duration</th>
                    <th className="py-1 pr-2">Watermark</th>
                    <th className="py-1">24h</th>
                  </tr>
                </thead>
                <tbody>
                  {health!.by_job.map((j) => (
                    <tr key={j.job_name} className="border-t border-border">
                      <td className="py-1.5 pr-2 font-medium text-foreground">{j.job_name}</td>
                      <td className="py-1.5 pr-2">
                        <StatusPill status={j.last_status} />
                      </td>
                      <td className="py-1.5 pr-2 text-muted">{fmtMs(j.last_duration_ms)}</td>
                      <td className="max-w-[10rem] truncate py-1.5 pr-2 font-mono text-[10px] text-muted">
                        {j.last_freshness_watermark ?? '—'}
                      </td>
                      <td className="py-1.5 text-muted">
                        {j.success_count_24h}/{j.failed_count_24h}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <h3 className="mt-4 text-xs font-semibold uppercase tracking-wide text-muted">
              Recent runs
            </h3>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-left text-[11px]" data-testid="pipeline-health-recent">
                <thead className="text-muted">
                  <tr>
                    <th className="py-1 pr-2">Started</th>
                    <th className="py-1 pr-2">Job</th>
                    <th className="py-1 pr-2">Status</th>
                    <th className="py-1 pr-2">In→Out</th>
                    <th className="py-1">ms</th>
                  </tr>
                </thead>
                <tbody>
                  {health!.recent.slice(0, 12).map((r) => (
                    <tr key={r.id} className="border-t border-border">
                      <td className="whitespace-nowrap py-1.5 pr-2 text-muted">{shortIso(r.started_at)}</td>
                      <td className="py-1.5 pr-2 font-medium text-foreground">
                        {r.job_name}
                        {r.asset_key ? (
                          <span className="ml-1 font-normal text-muted">({r.asset_key})</span>
                        ) : null}
                      </td>
                      <td className="py-1.5 pr-2">
                        <StatusPill status={r.status} />
                      </td>
                      <td className="py-1.5 pr-2 text-muted">
                        {r.rows_in ?? '—'}→{r.rows_out ?? '—'}
                      </td>
                      <td className="py-1.5 text-muted">{fmtMs(r.duration_ms)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <section className="rounded-2xl border border-border bg-surface p-4 shadow-sm">
        <h2 className="text-sm font-semibold">Activation funnel</h2>
        <ul className="mt-3 space-y-2" data-testid="insights-funnel">
          {(data?.funnel ?? []).map((s) => (
            <li key={s.step} className="flex items-center justify-between text-sm">
              <span className="font-medium text-foreground">{s.step.replace(/_/g, ' ')}</span>
              <span className="text-muted">
                {s.users}
                {s.conversion_from_prev != null && (
                  <span className="ml-2 text-xs text-muted">({pct(s.conversion_from_prev)} from prev)</span>
                )}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-2xl border border-border bg-surface p-4 shadow-sm">
        <h2 className="text-sm font-semibold">Weekly signup retention</h2>
        <p className="mt-1 text-xs text-muted">Rows = cohort week; columns = weeks since signup.</p>
        <RetentionHeatmap cells={data?.retention ?? []} />
      </section>

      <section className="rounded-2xl border border-border bg-surface p-4 shadow-sm">
        <h2 className="text-sm font-semibold">DAU trend</h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs" data-testid="insights-dau">
            <thead className="text-muted">
              <tr>
                <th className="py-1 pr-2">Day</th>
                <th className="py-1">DAU</th>
              </tr>
            </thead>
            <tbody>
              {(data?.dau_series ?? []).slice(-21).map((r) => (
                <tr key={r.day} className="border-t border-border">
                  <td className="py-1.5 pr-2">{r.day}</td>
                  <td className="py-1.5">{r.dau}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}

function StatusPill({ status }: { status: 'running' | 'success' | 'failed' | null }) {
  if (!status) return <span className="text-muted">—</span>
  const cls =
    status === 'success'
      ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300'
      : status === 'failed'
        ? 'bg-rose-500/15 text-rose-800 dark:text-rose-300'
        : 'bg-amber-500/15 text-amber-900 dark:text-amber-200'
  return (
    <span className={`inline-block rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase ${cls}`}>
      {status}
    </span>
  )
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-surface-muted px-3 py-2">
      <dt className="text-[11px] uppercase tracking-wide text-muted">{label}</dt>
      <dd className="mt-0.5 text-lg font-semibold text-foreground">{value}</dd>
    </div>
  )
}

function RetentionHeatmap({
  cells,
}: {
  cells: InsightsPayload['retention']
}) {
  const cohorts = [...new Set(cells.map((c) => c.cohort_week))].sort()
  const offsets = [...new Set(cells.map((c) => c.week_offset))].sort((a, b) => a - b)
  const byKey = new Map(cells.map((c) => [c.cohort_week + '|' + c.week_offset, c]))

  if (cohorts.length === 0) {
    return <p className="mt-2 text-sm text-muted">No retention cells yet — seed multi-week activity.</p>
  }

  return (
    <div className="mt-3 overflow-x-auto" data-testid="insights-retention">
      <table className="text-left text-[11px]">
        <thead>
          <tr className="text-muted">
            <th className="py-1 pr-2">Cohort</th>
            {offsets.map((o) => (
              <th key={o} className="px-1 py-1 font-medium">
                W{o}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cohorts.map((cohort) => (
            <tr key={cohort}>
              <td className="whitespace-nowrap py-1 pr-2 font-medium text-foreground">{cohort}</td>
              {offsets.map((o) => {
                const cell = byKey.get(cohort + '|' + o)
                const rate = cell?.retention_rate ?? 0
                const bg = `rgba(24, 69, 59, ${Math.min(0.85, 0.12 + rate * 0.75)})`
                return (
                  <td
                    key={o}
                    className="px-1 py-1 text-center text-white"
                    style={{
                      backgroundColor: cell ? bg : 'transparent',
                      color: cell ? (rate > 0.35 ? '#fff' : 'var(--foreground)') : 'transparent',
                    }}
                    title={cell ? `${cell.active_users}/${cell.cohort_size}` : undefined}
                  >
                    {cell ? pct(rate) : ''}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
