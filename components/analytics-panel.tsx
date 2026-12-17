'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { BarChart3, Eye } from 'lucide-react'
import { getApi } from '@/lib/ui-api'
import { useApp, useHoodContent } from '@/components/providers'
import type { QueryTrace } from '@/lib/ui-types'

interface LifetimeStats {
  post_id: number
  views: number
  unique_viewers: number
  total_dwell_ms: number
  avg_dwell_ms: number
  p50_dwell_ms: number | null
  p90_dwell_ms: number | null
  updated_at: string
}

interface DayStats extends LifetimeStats {
  day: string
}

interface DashRow {
  post_id: number
  body: string
  created_at: string
  views: number
  unique_viewers: number
  avg_dwell_ms: number
  total_dwell_ms: number
}

function fmtMs(ms: number | null | undefined) {
  if (ms == null || !Number.isFinite(ms)) return '—'
  if (ms < 1000) return Math.round(ms) + 'ms'
  return (ms / 1000).toFixed(1) + 's'
}

/** Per-post author analytics (lifetime + recent days). */
export function PostAnalyticsPanel({ postId }: { postId: number }) {
  const { user, authReady, setActionTraces, setHoodOpen } = useApp()
  const [lifetime, setLifetime] = useState<LifetimeStats | null>(null)
  const [days, setDays] = useState<DayStats[]>([])
  const [traces, setTraces] = useState<QueryTrace[]>([])
  const [error, setError] = useState<string | null>(null)
  const [forbidden, setForbidden] = useState(false)

  const load = useCallback(async () => {
    if (!user) return
    try {
      const r = await getApi().getPostAnalytics(postId)
      setLifetime(r.lifetime)
      setDays(r.days)
      setTraces(r.trace)
      setError(null)
      setForbidden(false)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed'
      if (msg.toLowerCase().includes('author') || msg.toLowerCase().includes('forbidden')) {
        setForbidden(true)
      } else {
        setError(msg)
      }
    }
  }, [postId, user])

  useEffect(() => {
    if (!authReady || !user) return
    const t = setTimeout(() => void load(), 0)
    return () => clearTimeout(t)
  }, [authReady, user, load])

  useHoodContent(
    { page: 'Post analytics #' + postId, traces },
    [traces, postId],
  )

  if (!user || forbidden) return null

  return (
    <section
      className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900"
      data-testid="post-analytics-panel"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
          <BarChart3 size={16} className="text-[#18453B] dark:text-emerald-400" />
          Analytics
        </h2>
        <button
          type="button"
          className="text-xs text-[#18453B] hover:underline dark:text-emerald-400"
          onClick={() => {
            setActionTraces(traces)
            setHoodOpen(true)
          }}
        >
          Under the Hood
        </button>
      </div>
      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
        Aggregates only — no who-viewed list. Counts appear after <code className="text-[11px]">npm run etl:views</code>.
      </p>
      {error && <p className="mt-2 text-sm text-rose-600">{error}</p>}
      {lifetime && (
        <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="post-analytics-lifetime">
          <Stat label="Views" value={String(lifetime.views)} />
          <Stat label="Unique viewers" value={String(lifetime.unique_viewers)} />
          <Stat label="Avg dwell" value={fmtMs(lifetime.avg_dwell_ms)} />
          <Stat label="p50 / p90" value={`${fmtMs(lifetime.p50_dwell_ms)} / ${fmtMs(lifetime.p90_dwell_ms)}`} />
        </dl>
      )}
      {days.length > 0 && (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs" data-testid="post-analytics-days">
            <thead className="text-slate-500">
              <tr>
                <th className="py-1 pr-2 font-medium">Day</th>
                <th className="py-1 pr-2 font-medium">Views</th>
                <th className="py-1 pr-2 font-medium">Uniques</th>
                <th className="py-1 font-medium">Avg dwell</th>
              </tr>
            </thead>
            <tbody>
              {days.slice(0, 14).map((d) => (
                <tr key={d.day} className="border-t border-slate-100 dark:border-slate-800">
                  <td className="py-1.5 pr-2">{d.day}</td>
                  <td className="py-1.5 pr-2">{d.views}</td>
                  <td className="py-1.5 pr-2">{d.unique_viewers}</td>
                  <td className="py-1.5">{fmtMs(d.avg_dwell_ms)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-slate-50 px-3 py-2 dark:bg-slate-800/60">
      <dt className="text-[11px] uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-slate-100">{value}</dd>
    </div>
  )
}

/** Author dashboard: top posts by views / avg dwell. */
export function AuthorAnalyticsDashboard() {
  const { user, authReady } = useApp()
  const [byViews, setByViews] = useState<DashRow[]>([])
  const [byDwell, setByDwell] = useState<DashRow[]>([])
  const [traces, setTraces] = useState<QueryTrace[]>([])
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!user) return
    try {
      const r = await getApi().getAuthorAnalyticsDashboard()
      setByViews(r.top_by_views)
      setByDwell(r.top_by_avg_dwell)
      setTraces(r.trace)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed')
    }
  }, [user])

  useEffect(() => {
    if (!authReady || !user) return
    const t = setTimeout(() => void load(), 0)
    return () => clearTimeout(t)
  }, [authReady, user, load])

  useHoodContent(
    { page: 'Author analytics', traces },
    [traces],
  )

  if (!authReady) return null
  if (!user) {
    return (
      <p className="text-sm text-slate-500">
        <Link href="/login" className="text-[#18453B] hover:underline">Log in</Link> to see your analytics.
      </p>
    )
  }

  return (
    <div className="space-y-6" data-testid="author-analytics-dashboard">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">Your post analytics</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Aggregates from <code className="text-xs">post_stats_lifetime</code> after ETL. Privacy: no who-viewed.
        </p>
      </div>
      {error && <p className="text-sm text-rose-600">{error}</p>}
      <DashTable title="Top by views" rows={byViews} testId="top-by-views" />
      <DashTable title="Top by avg dwell" rows={byDwell} testId="top-by-avg-dwell" metric="dwell" />
    </div>
  )
}

function DashTable({
  title,
  rows,
  testId,
  metric = 'views',
}: {
  title: string
  rows: DashRow[]
  testId: string
  metric?: 'views' | 'dwell'
}) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900">
      <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h2>
      {rows.length === 0 ? (
        <p className="mt-2 text-sm text-slate-500">No rolled-up views yet. Seed events and run ETL.</p>
      ) : (
        <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800" data-testid={testId}>
          {rows.map((r) => (
            <li key={r.post_id} className="flex items-start justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <Link href={'/post/' + r.post_id} className="line-clamp-2 text-sm font-medium text-slate-800 hover:underline dark:text-slate-100">
                  {r.body}
                </Link>
                <p className="mt-0.5 text-xs text-slate-500">#{r.post_id}</p>
              </div>
              <div className="shrink-0 text-right text-xs text-slate-600 dark:text-slate-300">
                <div className="flex items-center justify-end gap-1 font-semibold">
                  <Eye size={12} /> {r.views}
                </div>
                <div>{metric === 'dwell' ? fmtMs(r.avg_dwell_ms) + ' avg' : r.unique_viewers + ' uniques'}</div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
