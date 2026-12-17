'use client'

import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { Suspense, useState } from 'react'
import { getApi } from '@/lib/ui-api'
import { useApp, useHoodContent } from '@/components/providers'
import { scorePassword } from '@/lib/password-strength-client'
import type { QueryTrace } from '@/lib/ui-types'

function ResetForm() {
  const params = useSearchParams()
  const token = params.get('token') ?? ''
  const router = useRouter()
  const { refreshUser, bumpData, setHoodOpen } = useApp()
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [traces, setTraces] = useState<QueryTrace[]>([])
  const strength = scorePassword(password)

  useHoodContent({ page: 'Reset password', traces }, [traces])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = await getApi().resetPassword({ token, new_password: password })
      setTraces(res.trace ?? [])
      setHoodOpen(true)
      await refreshUser()
      bumpData()
      router.push('/feed')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reset failed')
    } finally {
      setBusy(false)
    }
  }

  if (!token) {
    return (
      <p role="alert" className="text-sm text-rose-600">
        Missing reset token. Request a new link from{' '}
        <Link href="/forgot-password" className="underline">
          forgot password
        </Link>
        .
      </p>
    )
  }

  return (
    <form onSubmit={submit} className="mt-6 space-y-4" data-testid="reset-password-form">
      <label className="block text-sm">
        <span className="mb-1 block font-medium">New password</span>
        <input
          name="new_password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          required
          className="w-full rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-600 dark:bg-slate-950"
        />
      </label>
      {password && (
        <p className="text-xs text-slate-500">
          Strength: <span className="font-medium">{strength.label}</span>
        </p>
      )}
      {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
      <button
        type="submit"
        disabled={busy || !strength.ok}
        className="w-full rounded-xl bg-[#18453B] py-2.5 font-semibold text-white disabled:opacity-50"
      >
        {busy ? 'Saving…' : 'Set new password'}
      </button>
    </form>
  )
}

export default function ResetPasswordPage() {
  return (
    <div className="mx-auto max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-700 dark:bg-slate-900">
      <h1 className="text-2xl font-bold tracking-tight">Reset password</h1>
      <p className="mt-1 text-sm text-slate-500">
        Single-use token (~30 min). New password is bcrypt-hashed; <code>token_version</code> bumps to invalidate other sessions.
      </p>
      <Suspense fallback={<p className="mt-4 text-sm text-slate-500">Loading…</p>}>
        <ResetForm />
      </Suspense>
      <p className="mt-4 text-center text-sm text-slate-500">
        <Link href="/learn/secure-reset" className="font-medium text-[#18453B] hover:underline">
          Learn: secure reset
        </Link>
      </p>
    </div>
  )
}
