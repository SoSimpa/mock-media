'use client'

import Link from 'next/link'
import { useState } from 'react'
import { getApi } from '@/lib/ui-api'
import { useHoodContent } from '@/components/providers'
import type { QueryTrace } from '@/lib/ui-types'

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [username, setUsername] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [traces, setTraces] = useState<QueryTrace[]>([])

  useHoodContent({ page: 'Forgot password', traces }, [traces])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      const res = await getApi().forgotPassword({
        email: email || undefined,
        username: username || undefined,
      })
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
      <h1 className="text-2xl font-bold tracking-tight">Forgot password</h1>
      <p className="mt-1 text-sm text-slate-500">
        We never say whether the account exists. In local/dev, open{' '}
        <Link href="/dev/outbox" className="font-medium text-[#18453B] underline">
          /dev/outbox
        </Link>{' '}
        for the reset link (hashed single-use token, ~30 min).
      </p>
      <form onSubmit={submit} className="mt-6 space-y-4" data-testid="forgot-password-form">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Email</span>
          <input
            name="email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-600 dark:bg-slate-950"
          />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Or username</span>
          <input
            name="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-600 dark:bg-slate-950"
          />
        </label>
        {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
        {message && (
          <p data-testid="forgot-password-message" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
            {message}
          </p>
        )}
        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-xl bg-[#18453B] py-2.5 font-semibold text-white disabled:opacity-50"
        >
          {busy ? 'Sending…' : 'Send reset link'}
        </button>
      </form>
      <p className="mt-4 text-center text-sm text-slate-500">
        <Link href="/login" className="font-medium text-[#18453B] hover:underline">
          Back to login
        </Link>
        {' · '}
        <Link href="/learn/secure-reset" className="font-medium text-[#18453B] hover:underline">
          Learn: secure reset
        </Link>
      </p>
    </div>
  )
}
