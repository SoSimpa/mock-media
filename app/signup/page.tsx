'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import bcrypt from 'bcryptjs'
import { Database } from 'lucide-react'
import { getApi } from '@/lib/ui-api'
import { useApp, useHoodContent } from '@/components/providers'
import { parseBcrypt } from '@/components/under-the-hood'
import type { QueryTrace } from '@/lib/ui-types'
import type { HashTrace } from '@/lib/ui-api'

export default function SignupPage() {
  const router = useRouter()
  const { refreshUser, bumpData, setHoodOpen } = useApp()
  const [form, setForm] = useState({ display_name: '', username: '', email: '', password: '' })
  const [preview, setPreview] = useState<string | null>(null)
  const [hashing, setHashing] = useState(false)
  const [stored, setStored] = useState<{ hash: string; username: string; server?: HashTrace } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [usersTrace, setUsersTrace] = useState<QueryTrace | null>(null)
  const saltRef = useRef<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Demo-only: compute a bcrypt hash (cost 10) in the browser as the user types.
  // The real app hashes on the server in lib/auth.ts and never sends the hash back.
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current)
    const pw = form.password
    timer.current = setTimeout(async () => {
      if (!pw) {
        setPreview(null)
        setHashing(false)
        return
      }
      setHashing(true)
      if (!saltRef.current) saltRef.current = await bcrypt.genSalt(10)
      const h = await bcrypt.hash(pw, saltRef.current)
      setPreview(h)
      setHashing(false)
    }, 350)
    return () => {
      if (timer.current) clearTimeout(timer.current)
    }
  }, [form.password])

  useEffect(() => {
    getApi().inspectUsersTable().then(setUsersTrace)
  }, [stored])

  const shownHash = stored?.hash ?? preview
  const parts = shownHash ? parseBcrypt(shownHash) : null

  useHoodContent(
    {
      page: 'Sign up',
      hash: shownHash
        ? { hash: shownHash, plaintextLength: form.password.length, source: stored ? 'signup-stored' : 'signup-preview', username: stored?.username, server: stored?.server }
        : null,
      traces: [
        {
          label: 'Create the account',
          sql: 'INSERT INTO users (username, email, password_hash, display_name)\nVALUES (?, ?, ?, ?);  -- password_hash = bcrypt(password, cost 10)',
          columns: [],
          rows: [],
          note: 'Only the bcrypt hash is written to users.password_hash. The plaintext password is discarded after hashing.',
        },
        ...(usersTrace ? [usersTrace] : []),
      ],
    },
    [shownHash, stored, usersTrace, form.password.length],
  )

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = await getApi().signup(form)
      const user = res.user
      const h = res.under_the_hood
      if (h && typeof h.hash === 'string') setStored({ hash: h.hash, username: user.username, server: h })
      else {
        const t = await getApi().inspectUsersTable()
        const row = t?.rows.find((r) => r.username === user.username)
        if (row && typeof row.password_hash === 'string') setStored({ hash: row.password_hash, username: user.username })
      }
      await refreshUser()
      bumpData()
      setHoodOpen(true)
      setTimeout(() => router.push('/feed'), 1800)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign up failed.')
    } finally {
      setBusy(false)
    }
  }

  const field = (name: keyof typeof form, label: string, type = 'text', extra: Record<string, string> = {}) => (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-slate-700">{label}</span>
      <input
        type={type}
        name={name}
        value={form[name]}
        onChange={(e) => setForm({ ...form, [name]: e.target.value })}
        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-[15px] outline-none focus:border-[#18453B] focus:ring-2 focus:ring-[#18453B]/15"
        required
        {...extra}
      />
    </label>
  )

  return (
    <div className="mx-auto grid max-w-5xl gap-6 lg:grid-cols-[1fr_1fr]">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <h1 className="text-2xl font-bold tracking-tight">Create your account</h1>
        <p className="mt-1 text-sm text-slate-500">Your password is hashed with bcrypt (cost 10) before anything is stored.</p>
        <form onSubmit={submit} className="mt-6 space-y-4" data-testid="signup-form">
          {field('display_name', 'Display name', 'text', { autoComplete: 'name' })}
          {field('username', 'Username', 'text', { autoComplete: 'username', placeholder: 'lowercase, 3-30 chars' })}
          {field('email', 'Email', 'email', { autoComplete: 'email' })}
          {field('password', 'Password', 'password', { autoComplete: 'new-password', placeholder: 'at least 8 characters' })}
          {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
          {stored && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700">Account created. Stored hash shown on the right. Redirecting to your feed…</p>}
          <button type="submit" disabled={busy || !!stored} className="w-full rounded-xl bg-[#18453B] py-2.5 font-semibold text-white hover:bg-[#12352d] disabled:opacity-50">
            {busy ? 'Hashing…' : 'Sign up'}
          </button>
        </form>
        <p className="mt-4 text-center text-sm text-slate-500">
          Already have an account?{' '}
          <Link href="/login" className="font-medium text-[#18453B] hover:underline">
            Log in
          </Link>
        </p>
      </div>

      <div className="rounded-2xl bg-slate-950 p-6 text-slate-100 shadow-sm sm:p-8" data-testid="signup-hash-card">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Database size={16} className="text-emerald-400" /> Under the Hood · plaintext → bcrypt hash
        </div>
        <div className="mt-5 space-y-4 text-sm">
          <div>
            <div className="text-xs uppercase tracking-wide text-slate-400">Password typed</div>
            <div className="mt-1 font-mono text-slate-200">{form.password ? '•'.repeat(form.password.length) + '  (' + form.password.length + ' chars)' : '—'}</div>
          </div>
          <div>
            <div className="text-xs uppercase tracking-wide text-slate-400">{stored ? 'Stored in users.password_hash' : 'bcrypt hash (preview)'}{hashing ? ' · hashing…' : ''}</div>
            {parts && shownHash ? (
              <div className="mt-1 break-all rounded-lg bg-slate-900 p-3 font-mono text-[13px] leading-6" data-testid="signup-hash-breakdown">
                <span className="text-slate-500">$</span>
                <span className="text-sky-300">{parts.version}</span>
                <span className="text-slate-500">$</span>
                <span className="text-amber-300">{String(parts.cost).padStart(2, '0')}</span>
                <span className="text-slate-500">$</span>
                <span className="text-emerald-300">{parts.salt}</span>
                <span className="text-fuchsia-300">{parts.checksum}</span>
              </div>
            ) : (
              <div className="mt-1 rounded-lg bg-slate-900 p-3 font-mono text-slate-500">Type a password to see its hash</div>
            )}
          </div>
          {parts && (
            <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
              <Legend color="text-sky-300" label="version" value={'$' + parts.version + '$'} />
              <Legend color="text-amber-300" label="cost" value={String(parts.cost)} />
              <Legend color="text-emerald-300" label="salt (22)" value={parts.salt} />
              <Legend color="text-fuchsia-300" label="hash (31)" value={parts.checksum} />
            </div>
          )}
          <p className="text-xs leading-5 text-slate-400">
            bcrypt is slow by design and salts every password, so leaked hashes are expensive to crack and identical passwords look different.
            The preview runs bcryptjs in the browser; the hash actually stored is computed on the server and returned in the signup response.
          </p>
          <button type="button" onClick={() => setHoodOpen(true)} className="text-xs font-medium text-emerald-300 hover:underline">
            Open the full Under the Hood panel →
          </button>
        </div>
      </div>
    </div>
  )
}

function Legend({ color, label, value }: { color: string; label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-lg bg-slate-900 p-2">
      <div className={'font-semibold ' + color}>{label}</div>
      <div className="truncate font-mono text-slate-300" title={value}>{value}</div>
    </div>
  )
}

