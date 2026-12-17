'use client'

import Link from 'next/link'
import { useState } from 'react'
import { getApi } from '@/lib/ui-api'
import { useHoodContent } from '@/components/providers'
import type { QueryTrace } from '@/lib/ui-types'

export default function ForgotUsernamePage() {
  const [email, setEmail] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [traces, setTraces] = useState<QueryTrace[]>([])

  useHoodContent({ page: 'Forgot username', traces }, [traces])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      const res = await getApi().forgotUsername({ email })
      setMessage(res.message)
      setTraces(res.trace ?? [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-700 dark:bg-slate-900">
      <h1 className="text-2xl font-bold tracking-tight">Forgot username</h1>
      <p className="mt-1 text-sm text-slate-500">
        Same generic response whether or not the email is registered. The outbox email includes the username when found.
      </p>
      <form onSubmit={submit} className="mt-6 space-y-4" data-testid="forgot-username-form">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Email</span>
          <input
            name="email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            className="w-full rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-600 dark:bg-slate-950"
          />
        </label>
        {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
        {message && (
          <p data-testid="forgot-username-message" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
            {message}
          </p>
        )}
        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-xl bg-[#18453B] py-2.5 font-semibold text-white disabled:opacity-50"
        >
          {busy ? 'Sending…' : 'Email my username'}
        </button>
      </form>
      <p className="mt-4 text-center text-sm text-slate-500">
        <Link href="/login" className="font-medium text-[#18453B] hover:underline">
          Back to login
        </Link>
        {' · '}
        <Link href="/dev/outbox" className="font-medium text-[#18453B] hover:underline">
          Dev outbox
        </Link>
      </p>
    </div>
  )
}
