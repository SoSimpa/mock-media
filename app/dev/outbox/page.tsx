'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { getApi } from '@/lib/ui-api'
import { useHoodContent } from '@/components/providers'
import type { QueryTrace } from '@/lib/ui-types'

type OutboxMessage = {
  id: number
  kind: string
  to_email: string
  subject: string
  body: string
  meta_json: string | null
  created_at: string
}

export default function DevOutboxPage() {
  const [messages, setMessages] = useState<OutboxMessage[]>([])
  const [error, setError] = useState<string | null>(null)
  const [traces, setTraces] = useState<QueryTrace[]>([])

  useHoodContent({ page: 'Dev outbox', traces }, [traces])

  const load = useCallback(async () => {
    try {
      const res = await getApi().devOutbox()
      setMessages(res.messages)
      setTraces(res.trace ?? [])
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Outbox unavailable')
      setMessages([])
    }
  }, [])

  useEffect(() => {
    const t = setTimeout(() => void load(), 0)
    return () => clearTimeout(t)
  }, [load])

  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="text-2xl font-bold tracking-tight">Dev email outbox</h1>
      <p className="mt-1 text-sm text-slate-500">
        No real SMTP — messages land in <code>email_outbox</code>. Available when{' '}
        <code>NODE_ENV !== &quot;production&quot;</code> or <code>DEBUG_ENDPOINTS=1</code>.
      </p>
      <div className="mt-3 flex gap-3 text-sm">
        <button type="button" onClick={() => void load()} className="font-medium text-[#18453B] underline">
          Refresh
        </button>
        <Link href="/forgot-password" className="text-slate-600 underline">
          Forgot password
        </Link>
        <Link href="/forgot-username" className="text-slate-600 underline">
          Forgot username
        </Link>
      </div>
      {error && (
        <p role="alert" className="mt-4 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {error}
        </p>
      )}
      <ul className="mt-6 space-y-4" data-testid="outbox-list">
        {messages.length === 0 && !error && (
          <li className="text-sm text-slate-500">No messages yet.</li>
        )}
        {messages.map((m) => (
          <li
            key={m.id}
            data-testid="outbox-message"
            className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">{m.kind}</span>
              <time className="text-xs text-slate-400">{m.created_at}</time>
            </div>
            <div className="mt-1 text-sm font-medium">To: {m.to_email}</div>
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">{m.subject}</div>
            <pre className="mt-3 whitespace-pre-wrap break-all rounded-lg bg-slate-50 p-3 font-mono text-xs dark:bg-slate-950">
              {m.body}
            </pre>
          </li>
        ))}
      </ul>
    </div>
  )
}
