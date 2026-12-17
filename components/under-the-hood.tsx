'use client'

import { useEffect, useState } from 'react'
import { Database, KeyRound, ShieldCheck, X, Clock, AlertTriangle } from 'lucide-react'
import { useApp } from './providers'

/** Split a bcrypt hash: $2b$10$<22-char salt><31-char checksum>. */
export function parseBcrypt(hash: string) {
  const m = /^\$(2[aby]?)\$(\d{2})\$(.{22})(.{31})$/.exec(hash)
  if (!m) return null
  return { version: m[1], cost: Number(m[2]), salt: m[3], checksum: m[4] }
}

function Section({ icon, title, children, testId }: { icon: React.ReactNode; title: string; children: React.ReactNode; testId: string }) {
  return (
    <section data-testid={testId} className="rounded-xl border border-slate-700/70 bg-slate-900/60">
      <header className="flex items-center gap-2 border-b border-slate-700/70 px-4 py-2.5 text-sm font-semibold text-slate-100">
        {icon}
        {title}
      </header>
      <div className="px-4 py-3">{children}</div>
    </section>
  )
}

function HashSection() {
  const { hood } = useApp()
  const h = hood.hash
  const parsed = h ? parseBcrypt(h.hash) : null
  const parts = parsed && h?.server
    ? {
        version: typeof h.server.version === 'string' ? h.server.version : parsed.version,
        cost: typeof h.server.cost === 'number' ? h.server.cost : parsed.cost,
        salt: typeof h.server.salt === 'string' ? h.server.salt : parsed.salt,
        checksum: typeof h.server.digest === 'string' ? h.server.digest : parsed.checksum,
      }
    : parsed
  return (
    <Section testId="hood-hash" icon={<KeyRound size={16} className="text-emerald-400" />} title="Password hashing (bcrypt)">
      {!h || !parts ? (
        <p className="text-sm text-slate-400">
          Go to <span className="text-slate-200">Sign up</span> and type a password to watch it become a bcrypt hash, or open the users table below.
        </p>
      ) : (
        <div className="space-y-3 text-sm">
          <p className="text-xs text-slate-400">
            {h.source === 'signup-preview' && 'Live preview computed in the browser with bcryptjs (cost 10). The stored hash is computed on the server and shown after sign-up.'}
            {h.source === 'signup-stored' && 'Hash stored by the server for the new account' + (h.username ? ' @' + h.username : '') + ' (from the signup response).'}
            {h.source === 'users-table' && 'Example hash from the users table.'}
          </p>
          <div className="break-all rounded-lg bg-slate-950 p-3 font-mono text-[13px] leading-6" data-testid="hash-breakdown">
            <span className="text-slate-500">$</span>
            <span className="rounded bg-sky-500/20 px-0.5 text-sky-300">{parts.version}</span>
            <span className="text-slate-500">$</span>
            <span className="rounded bg-amber-500/20 px-0.5 text-amber-300">{String(parts.cost).padStart(2, '0')}</span>
            <span className="text-slate-500">$</span>
            <span className="rounded bg-emerald-500/20 px-0.5 text-emerald-300">{parts.salt}</span>
            <span className="rounded bg-fuchsia-500/20 px-0.5 text-fuchsia-300">{parts.checksum}</span>
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs">
            <dt className="text-sky-300">Version</dt>
            <dd className="text-slate-300">
              <code>${parts.version}$</code> — bcrypt format identifier{parts.version === '2b' ? ' (bcryptjs writes $2b$; $2a$/$2y$ are equivalent variants)' : ''}
            </dd>
            <dt className="text-amber-300">Cost</dt>
            <dd className="text-slate-300">
              {parts.cost} → 2<sup>{parts.cost}</sup> = {(2 ** parts.cost).toLocaleString()} key-setup rounds (deliberately slow)
            </dd>
            <dt className="text-emerald-300">Salt</dt>
            <dd className="text-slate-300">
              {parts.salt.length} chars, bcrypt base64 — random per user, so equal passwords get different hashes
            </dd>
            <dt className="text-fuchsia-300">Hash</dt>
            <dd className="text-slate-300">{parts.checksum.length} chars — the bcrypt output. One-way: it cannot be reversed to the password.</dd>
            <dt className="text-slate-400">Plaintext</dt>
            <dd className="text-slate-300">
              {h.plaintextLength > 0 ? h.plaintextLength + ' characters typed — ' : ''}never stored, never shown here
            </dd>
          </dl>
        </div>
      )}
    </Section>
  )
}

function fmtCountdown(sec: number) {
  const s = Math.abs(sec)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  return (h > 0 ? h + 'h ' : '') + m + 'm ' + String(r).padStart(2, '0') + 's'
}

function JwtSection() {
  const { jwt } = useApp()
  const [now, setNow] = useState(0)
  useEffect(() => {
    const tick = () => setNow(Math.floor(Date.now() / 1000))
    const first = setTimeout(tick, 0)
    const t = setInterval(tick, 1000)
    return () => {
      clearTimeout(first)
      clearInterval(t)
    }
  }, [])
  const state = jwt?.token_state ?? 'logged_out'
  const payload = jwt?.payload ?? null
  const exp = payload && typeof payload.exp === 'number' ? payload.exp : null
  const hasToken = !!jwt && state !== 'logged_out' && (!!jwt.header || !!payload)

  const badge = {
    logged_out: ['Logged out', 'bg-slate-700 text-slate-200'],
    valid: ['Valid', 'bg-emerald-500/20 text-emerald-300'],
    expired: ['Expired', 'bg-rose-500/20 text-rose-300'],
    invalid: ['Invalid', 'bg-amber-500/20 text-amber-300'],
  }[state]

  return (
    <Section testId="hood-jwt" icon={<ShieldCheck size={16} className="text-sky-400" />} title="JWT inspector">
      <div className="space-y-3 text-sm">
        <div className="flex items-center justify-between">
          <span data-testid="jwt-state" className={'rounded-full px-2.5 py-0.5 text-xs font-semibold ' + badge[1]}>
            {badge[0]}
          </span>
          {exp != null && now > 0 && (
            <span className="flex items-center gap-1 text-xs text-slate-300">
              <Clock size={13} />
              {state === 'expired' || exp <= now ? 'expired ' + fmtCountdown(exp - now) + ' ago' : 'expires in ' + fmtCountdown(exp - now)}
            </span>
          )}
        </div>
        {!hasToken ? (
          <p className="text-slate-400">
            {state === 'logged_out' ? 'No session cookie. Log in or sign up to get a signed JWT (HS256).' : 'The session cookie holds a token the server reports as ' + state + '.'}
          </p>
        ) : (
          <>
            {jwt?.signature && (
              <div className="text-xs text-slate-400">
                signature (base64url): <span className="break-all font-mono text-amber-300">{jwt.signature}</span>
              </div>
            )}
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
              <div>
                <div className="mb-1 text-xs font-semibold text-sky-300">Header (decoded)</div>
                <pre className="overflow-auto rounded-lg bg-slate-950 p-2.5 font-mono text-xs text-slate-200">{JSON.stringify(jwt?.header, null, 2)}</pre>
              </div>
              <div>
                <div className="mb-1 text-xs font-semibold text-fuchsia-300">Payload (decoded)</div>
                <pre data-testid="jwt-payload" className="overflow-auto rounded-lg bg-slate-950 p-2.5 font-mono text-xs text-slate-200">{JSON.stringify(payload, null, 2)}</pre>
              </div>
            </div>
            {exp != null && (
              <p className="text-xs text-slate-400">
                exp {exp} = {new Date(exp * 1000).toLocaleString('en-US', { timeZone: 'America/Detroit' })} ET
                {typeof payload?.iat === 'number' && ' · iat ' + new Date(payload.iat * 1000).toLocaleTimeString('en-US', { timeZone: 'America/Detroit' }) + ' ET'}
              </p>
            )}
            {state === 'expired' && (
              <p className="flex items-start gap-1.5 rounded-lg bg-rose-500/10 p-2 text-xs text-rose-200" data-testid="hood-session-expired">
                <AlertTriangle size={14} className="mt-0.5 shrink-0" /> Your session has expired. Please log in again — the server rejects expired JWTs on protected actions.
              </p>
            )}
          </>
        )}
        <p className="text-xs text-slate-500">
          The JWT lives in the httpOnly <code>ms_token</code> cookie, so browser JavaScript cannot read it. The server reads and verifies the cookie and
          returns only the decoded parts via <code>GET /api/auth/inspect</code>; the token state shown here is the server&apos;s verdict.
        </p>
      </div>
    </Section>
  )
}

function cell(v: unknown) {
  if (v === null || v === undefined) return <span className="text-slate-500">NULL</span>
  if (typeof v === 'boolean') return v ? '1' : '0'
  return String(v)
}

export function RowsTable({ columns, rows }: { columns: string[]; rows: Record<string, unknown>[] }) {
  if (rows.length === 0) return <p className="text-xs text-slate-400">0 rows returned.</p>
  return (
    <div className="max-h-72 overflow-auto rounded-lg border border-slate-700/70">
      <table className="w-full border-collapse text-left font-mono text-[11.5px]">
        <thead className="sticky top-0 bg-slate-800 text-slate-300">
          <tr>
            {columns.map((c) => (
              <th key={c} className="whitespace-nowrap px-2.5 py-1.5 font-semibold">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-slate-800 odd:bg-slate-900/40">
              {columns.map((c) => {
                const v = r[c]
                const isHash = c === 'password_hash' && typeof v === 'string'
                return (
                  <td key={c} className={'max-w-[260px] truncate px-2.5 py-1.5 text-slate-200 ' + (isHash ? 'text-emerald-300' : '')} title={v == null ? 'NULL' : String(v)}>
                    {cell(v)}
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

function SqlSection() {
  const { hood, actionTraces } = useApp()
  const traces = [...actionTraces, ...hood.traces]
  return (
    <Section testId="hood-sql" icon={<Database size={16} className="text-fuchsia-400" />} title={'SQL behind this page · ' + hood.page}>
      {traces.length === 0 ? (
        <p className="text-sm text-slate-400">No query for this view yet.</p>
      ) : (
        <div className="space-y-4">
          {traces.map((t, i) => (
            <div key={i} className="space-y-2">
              <div className="text-xs font-semibold text-slate-200">{t.label}</div>
              <pre className="overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-[12px] leading-5 text-emerald-200">{t.sql}</pre>
              {t.params && Object.keys(t.params).length > 0 && (
                <div className="break-all font-mono text-[11px] text-slate-400">
                  params: <span className="text-amber-200">{JSON.stringify(t.params)}</span>
                </div>
              )}
              <div className="text-xs text-slate-400">{t.rows.length} row{t.rows.length === 1 ? '' : 's'} returned</div>
              <RowsTable columns={t.columns} rows={t.rows} />
              {t.note && <p className="text-xs leading-5 text-slate-400">{t.note}</p>}
            </div>
          ))}
        </div>
      )}
    </Section>
  )
}

export function UnderTheHood() {
  const { hoodOpen, setHoodOpen } = useApp()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setHoodOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setHoodOpen])

  return (
    <>
      {!hoodOpen && (
        <button
          type="button"
          data-testid="hood-toggle"
          onClick={() => setHoodOpen(true)}
          className="fixed bottom-20 right-4 z-40 flex items-center gap-2 rounded-full bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white shadow-lg ring-1 ring-white/10 transition hover:bg-slate-800 md:bottom-6"
        >
          <Database size={16} className="text-emerald-400" />
          Under the Hood
        </button>
      )}
      <aside
        data-testid="hood-drawer"
        aria-hidden={!hoodOpen}
        aria-label="Under the Hood"
        className={'fixed inset-x-0 bottom-0 z-50 flex max-h-[85vh] flex-col rounded-t-2xl bg-slate-950 text-slate-100 shadow-2xl ring-1 ring-white/10 transition-transform duration-300 lg:inset-y-0 lg:left-auto lg:right-0 lg:max-h-none lg:w-[480px] lg:rounded-none ' + (
          hoodOpen ? 'translate-y-0 lg:translate-x-0' : 'translate-y-full lg:translate-y-0 lg:translate-x-full'
        )}
      >
        <header className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2 font-semibold">
            <Database size={18} className="text-emerald-400" /> Under the Hood
          </div>
          <button
            type="button"
            data-testid="hood-close"
            onClick={() => setHoodOpen(false)}
            aria-label="Close Under the Hood"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X size={18} />
          </button>
        </header>
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          <HashSection />
          <JwtSection />
          <SqlSection />
        </div>
      </aside>
    </>
  )
}
