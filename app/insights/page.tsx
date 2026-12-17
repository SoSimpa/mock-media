'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { getApi } from '@/lib/ui-api'
import { useApp, useHoodContent } from '@/components/providers'
import type { QueryTrace } from '@/lib/ui-types'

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
}

function pct(n: number | null | undefined) {
  if (n == null || !Number.isFinite(n)) return '—'
  return (n * 100).toFixed(1) + '%'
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
      <p className="mx-auto max-w-2xl text-sm text-slate-500">
        <Link href="/login" className="text-[#18453B] hover:underline">
          Log in
        </Link>{' '}
        to view engagement insights.
      </p>
    )
  }

  const latest = data?.stickiness[data.stickiness.length - 1]

  return (
    <div className="mx-auto max-w-3xl space-y-6" data-testid="insights-page">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">Engagement insights</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            DAU/WAU/MAU, signup retention, and activation funnel from SQLite activity unions. SQL in Under the Hood.
          </p>
        </div>
        <button
          type="button"
          className="rounded-xl border border-slate-200 px-3 py-1.5 text-sm text-[#18453B] hover:bg-slate-50 dark:border-slate-700 dark:text-emerald-400"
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

      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900">
        <h2 className="text-sm font-semibold">Activation funnel</h2>
        <ul className="mt-3 space-y-2" data-testid="insights-funnel">
          {(data?.funnel ?? []).map((s) => (
            <li key={s.step} className="flex items-center justify-between text-sm">
              <span className="font-medium text-slate-800 dark:text-slate-100">{s.step.replace(/_/g, ' ')}</span>
              <span className="text-slate-600 dark:text-slate-300">
                {s.users}
                {s.conversion_from_prev != null && (
                  <span className="ml-2 text-xs text-slate-400">({pct(s.conversion_from_prev)} from prev)</span>
                )}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900">
        <h2 className="text-sm font-semibold">Weekly signup retention</h2>
        <p className="mt-1 text-xs text-slate-500">Rows = cohort week; columns = weeks since signup.</p>
        <RetentionHeatmap cells={data?.retention ?? []} />
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900">
        <h2 className="text-sm font-semibold">DAU trend</h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs" data-testid="insights-dau">
            <thead className="text-slate-500">
              <tr>
                <th className="py-1 pr-2">Day</th>
                <th className="py-1">DAU</th>
              </tr>
            </thead>
            <tbody>
              {(data?.dau_series ?? []).slice(-21).map((r) => (
                <tr key={r.day} className="border-t border-slate-100 dark:border-slate-800">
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

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-slate-50 px-3 py-2 dark:bg-slate-800/60">
      <dt className="text-[11px] uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-lg font-semibold text-slate-900 dark:text-slate-100">{value}</dd>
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
    return <p className="mt-2 text-sm text-slate-500">No retention cells yet — seed multi-week activity.</p>
  }

  return (
    <div className="mt-3 overflow-x-auto" data-testid="insights-retention">
      <table className="text-left text-[11px]">
        <thead>
          <tr className="text-slate-500">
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
              <td className="whitespace-nowrap py-1 pr-2 font-medium text-slate-700 dark:text-slate-200">{cohort}</td>
              {offsets.map((o) => {
                const cell = byKey.get(cohort + '|' + o)
                const rate = cell?.retention_rate ?? 0
                const bg = `rgba(24, 69, 59, ${Math.min(0.85, 0.12 + rate * 0.75)})`
                return (
                  <td
                    key={o}
                    className="px-1 py-1 text-center text-white"
                    style={{ backgroundColor: cell ? bg : 'transparent', color: cell && rate > 0.35 ? '#fff' : '#334155' }}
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
