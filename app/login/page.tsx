'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { getApi, DEMO_PASSWORD, type LoginResponse } from '@/lib/ui-api'
import { useApp, useHoodContent } from '@/components/providers'
import { parseBcrypt } from '@/components/under-the-hood'
import type { QueryTrace } from '@/lib/ui-types'

export default function LoginPage() {
  const router = useRouter()
  const { refreshUser, bumpData, setHoodOpen, user, jwt } = useApp()
  const [username, setUsername] = useState('anton_v')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [usersTrace, setUsersTrace] = useState<QueryTrace | null>(null)
  const [result, setResult] = useState<LoginResponse | null>(null)

  useEffect(() => {
    getApi().inspectUsersTable().then(setUsersTrace)
  }, [])

  const check = result?.under_the_hood?.password_check
  // Prefer the login response's JWT details; otherwise the server's view of the current cookie.
  const header = result?.under_the_hood?.jwt?.header ?? jwt?.header ?? null
  const payload = result?.under_the_hood?.jwt?.payload ?? jwt?.payload ?? null
  const state = result ? 'valid' : (jwt?.token_state ?? 'logged_out')
  const storedParts = check?.stored_hash ? parseBcrypt(check.stored_hash) : null

  const traces: QueryTrace[] = [
    {
      label: 'Login lookup: fetch the stored hash, then bcrypt.compare()',
      sql: 'SELECT id, username, email, password_hash\nFROM users\nWHERE username = ? OR email = ?;  -- then verifyPassword(password, password_hash)',
      params: { login: username || '?' },
      columns: [],
      rows: [],
      note: 'Unknown user and wrong password return the same 401 INVALID_CREDENTIALS message.',
    },
    ...(usersTrace ? [usersTrace] : []),
  ]

  useHoodContent(
    {
      page: 'Log in',
      traces,
      hash: check?.stored_hash
        ? { hash: check.stored_hash, plaintextLength: 0, source: 'users-table', username: result?.user.username }
        : null,
    },
    [usersTrace, result, username],
  )

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = await getApi().login({ username, password })
      setResult(res)
      await refreshUser()
      bumpData()
      setHoodOpen(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed.')
    } finally {
      setBusy(false)
    }
  }

  const showJwt = !!header || !!payload

  return (
    <div className="mx-auto grid max-w-5xl gap-6 lg:grid-cols-2">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <h1 className="text-2xl font-bold tracking-tight">Welcome back</h1>
        <p className="mt-1 text-sm text-slate-500">Log in to see posts from people you follow.</p>
        <form onSubmit={submit} className="mt-6 space-y-4" data-testid="login-form">
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-slate-700">Username</span>
            <input name="username" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-[15px] outline-none focus:border-[#18453B] focus:ring-2 focus:ring-[#18453B]/15" />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-slate-700">Password</span>
            <input name="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-[15px] outline-none focus:border-[#18453B] focus:ring-2 focus:ring-[#18453B]/15" />
          </label>
          {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
          <button type="submit" disabled={busy} className="w-full rounded-xl bg-[#18453B] py-2.5 font-semibold text-white hover:bg-[#12352d] disabled:opacity-50">
            {busy ? 'Checking…' : 'Log in'}
          </button>
        </form>
        <p className="mt-3 flex flex-wrap justify-center gap-x-3 gap-y-1 text-center text-sm text-slate-500">
          <Link href="/forgot-password" className="font-medium text-[#18453B] hover:underline" data-testid="forgot-password-link">
            Forgot password?
          </Link>
          <Link href="/forgot-username" className="font-medium text-[#18453B] hover:underline" data-testid="forgot-username-link">
            Forgot username?
          </Link>
        </p>
        <div className="mt-4 rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
          Demo accounts: <code>anton_v</code>, <code>maya_chen</code>, <code>leo_park</code> … all with password <code>{DEMO_PASSWORD}</code>.
        </div>
        <p className="mt-4 text-center text-sm text-slate-500">
          New here?{' '}
          <Link href="/signup" className="font-medium text-[#18453B] hover:underline">Sign up</Link>
        </p>
      </div>

      <div className="rounded-2xl bg-slate-950 p-6 text-slate-100 shadow-sm sm:p-8" data-testid="login-jwt-card">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <ShieldCheck size={16} className="text-sky-400" /> Under the Hood · JWT issued on login
        </div>
        {!showJwt ? (
          <p className="mt-5 text-sm text-slate-400">Log in to receive a signed JWT (stored in the httpOnly <code>ms_token</code> cookie). Its header, payload and expiry will appear here.</p>
        ) : (
          <div className="mt-5 space-y-4 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-slate-300">{user ? 'Signed in as @' + user.username : result ? 'Signed in as @' + result.user.username : 'Session cookie present'}</span>
              <span data-testid="login-jwt-state" className={'rounded-full px-2.5 py-0.5 text-xs font-semibold ' + (state === 'valid' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300')}>
                {state}
              </span>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <div className="mb-1 text-xs font-semibold text-sky-300">Header</div>
                <pre className="rounded-lg bg-slate-900 p-3 font-mono text-xs">{JSON.stringify(header, null, 2)}</pre>
              </div>
              <div>
                <div className="mb-1 text-xs font-semibold text-fuchsia-300">Payload</div>
                <pre data-testid="login-jwt-payload" className="rounded-lg bg-slate-900 p-3 font-mono text-xs">{JSON.stringify(payload, null, 2)}</pre>
              </div>
            </div>
            {typeof payload?.exp === 'number' && (
              <p className="text-xs text-slate-400">
                Expires {new Date(payload.exp * 1000).toLocaleString('en-US', { timeZone: 'America/Detroit' })} ET
                {typeof payload.iat === 'number' && ' · issued ' + new Date(payload.iat * 1000).toLocaleTimeString('en-US', { timeZone: 'America/Detroit' }) + ' ET'}
              </p>
            )}
            {check && (
              <div className="rounded-lg bg-slate-900 p-3 text-xs" data-testid="login-password-check">
                <div className="mb-1 font-semibold text-slate-200">Password check ({check.algorithm ?? 'bcrypt'}, cost {check.cost ?? 10})</div>
                {check.stored_hash && (
                  <div className="break-all font-mono leading-5">
                    <span className="text-slate-500">stored_hash: </span>
                    {storedParts ? (
                      <>
                        <span className="text-slate-500">$</span><span className="text-sky-300">{storedParts.version}</span>
                        <span className="text-slate-500">$</span><span className="text-amber-300">{String(storedParts.cost).padStart(2, '0')}</span>
                        <span className="text-slate-500">$</span><span className="text-emerald-300">{storedParts.salt}</span>
                        <span className="text-fuchsia-300">{storedParts.checksum}</span>
                      </>
                    ) : (
                      <span className="text-slate-300">{check.stored_hash}</span>
                    )}
                  </div>
                )}
                <div className={check.match ? 'mt-1 text-emerald-300' : 'mt-1 text-rose-300'}>match: {String(check.match)}</div>
              </div>
            )}
            <p className="text-xs text-slate-500">
              The token itself stays in the httpOnly cookie. These decoded parts come from the server (login response / <code>GET /api/auth/inspect</code>).
            </p>
            <button type="button" onClick={() => router.push('/feed')} className="rounded-xl bg-white px-4 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-200">
              Continue to feed →
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
