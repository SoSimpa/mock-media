'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import type { SchemaSnapshot, SchemaTable } from '@/lib/schema-introspect'
import { SchemaDiagram } from './schema-diagram'
import { useHoodContent } from './providers'

function TableCard({ table }: { table: SchemaTable }) {
  const pkCols = table.columns.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk)
  return (
    <article
      id={table.name}
      data-testid={'schema-table-' + table.name}
      className="scroll-mt-24 rounded-2xl border border-border bg-surface shadow-sm"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div>
          <h2 className="font-mono text-lg font-semibold text-foreground">{table.name}</h2>
          <p className="text-xs text-muted">
            {table.type}
            {pkCols.length ? ' · PK: ' + pkCols.map((c) => c.name).join(', ') : ''}
            {table.foreignKeys.length ? ' · ' + table.foreignKeys.length + ' FK' + (table.foreignKeys.length === 1 ? '' : 's') : ''}
          </p>
        </div>
        <Link href={'/learn'} className="text-xs font-medium text-brand hover:underline">
          Lessons →
        </Link>
      </header>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[480px] text-left text-sm">
          <thead className="bg-surface-muted text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="px-4 py-2 font-medium">Column</th>
              <th className="px-4 py-2 font-medium">Type</th>
              <th className="px-4 py-2 font-medium">Null</th>
              <th className="px-4 py-2 font-medium">Default</th>
            </tr>
          </thead>
          <tbody>
            {table.columns.map((c) => (
              <tr key={c.name} className="border-t border-border">
                <td className="px-4 py-1.5 font-mono text-[13px]">
                  {c.name}
                  {c.pk > 0 ? <span className="ml-1 text-[10px] font-sans font-semibold uppercase text-amber-600 dark:text-amber-400">pk</span> : null}
                </td>
                <td className="px-4 py-1.5 font-mono text-[13px] text-muted">{c.type}</td>
                <td className="px-4 py-1.5 text-muted">{c.notnull ? 'NOT NULL' : 'yes'}</td>
                <td className="px-4 py-1.5 font-mono text-[12px] text-muted">{c.dflt_value ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {table.indexes.length > 0 && (
        <div className="border-t border-border px-4 py-3">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Indexes</h3>
          <ul className="space-y-1.5 text-sm">
            {table.indexes.map((idx) => (
              <li key={idx.name} className="font-mono text-[13px] text-foreground">
                <span className="text-foreground">{idx.name}</span>
                <span className="text-muted"> ({idx.columns.join(', ')})</span>
                {idx.unique ? <span className="ml-1 text-[10px] font-sans font-semibold uppercase text-sky-600 dark:text-sky-400">unique</span> : null}
                {idx.origin === 'pk' ? <span className="ml-1 text-[10px] font-sans font-semibold uppercase text-amber-600 dark:text-amber-400">pk</span> : null}
              </li>
            ))}
          </ul>
        </div>
      )}

      {table.foreignKeys.length > 0 && (
        <div className="border-t border-border px-4 py-3">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Foreign keys</h3>
          <ul className="space-y-1.5 text-sm">
            {table.foreignKeys.map((fk, i) => (
              <li key={i} className="font-mono text-[13px] text-foreground">
                <span>{fk.from}</span>
                <span className="text-muted"> → </span>
                <a href={`#${fk.table}`} className="text-brand hover:underline">
                  {fk.table}.{fk.to}
                </a>
                <span className="ml-2 font-sans text-xs text-muted">
                  ON DELETE {fk.on_delete} · ON UPDATE {fk.on_update}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {table.sql && (
        <details className="border-t border-border px-4 py-2">
          <summary className="cursor-pointer text-xs font-medium text-muted hover:text-foreground">
            CREATE statement
          </summary>
          <pre className="mt-2 overflow-x-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] leading-5 text-emerald-200">{table.sql}</pre>
        </details>
      )}
    </article>
  )
}

export function SchemaExplorer({ snapshot }: { snapshot: SchemaSnapshot }) {
  const [q, setQ] = useState('')
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase()
    if (!needle) return snapshot.tables
    return snapshot.tables.filter(
      (t) =>
        t.name.includes(needle) ||
        t.columns.some((c) => c.name.toLowerCase().includes(needle)) ||
        t.indexes.some((i) => i.name.toLowerCase().includes(needle)),
    )
  }, [q, snapshot.tables])

  useHoodContent(
    {
      page: 'Schema explorer',
      traces: [
        {
          label: 'sqlite_master catalog',
          sql: snapshot.masterSql,
          params: {},
          columns: ['type', 'name', 'tbl_name', 'sql'],
          rows: snapshot.tables.slice(0, 8).map((t) => ({ type: t.type, name: t.name, tbl_name: t.name, sql: t.sql })),
          note: 'Tables/columns/indexes/FKs below also use PRAGMA table_info, index_list, index_info, and foreign_key_list.',
        },
      ],
    },
    [snapshot],
  )

  useEffect(() => {
    if (typeof window === 'undefined') return
    const id = window.location.hash.replace(/^#/, '')
    if (!id) return
    const el = document.getElementById(id)
    el?.scrollIntoView({ block: 'start' })
  }, [])

  return (
    <div className="space-y-6" data-testid="schema-explorer">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Schema explorer</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Live catalog from <code className="font-mono text-[13px]">sqlite_master</code> and PRAGMA introspection — the same SQLite file the API uses.
          </p>
        </div>
        <label className="block text-sm">
          <span className="sr-only">Filter tables</span>
          <input
            data-testid="schema-filter"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Filter tables or columns…"
            className="w-64 rounded-xl border border-border bg-surface px-3 py-2 text-sm outline-none focus-visible:border-brand focus-visible:ring-2 focus-visible:ring-brand/25"
          />
        </label>
      </div>

      <section id="diagram" className="scroll-mt-24 space-y-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Relationship diagram</h2>
        <SchemaDiagram tables={snapshot.tables} edges={snapshot.edges} />
      </section>

      <nav aria-label="Tables" className="flex flex-wrap gap-2">
        {snapshot.tables.map((t) => (
          <a
            key={t.name}
            href={`#${t.name}`}
            className="rounded-lg border border-border bg-surface px-2.5 py-1 font-mono text-xs text-foreground hover:border-brand hover:text-brand"
          >
            {t.name}
          </a>
        ))}
      </nav>

      <div className="space-y-4">
        {filtered.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border p-8 text-center text-muted">No tables match.</p>
        ) : (
          filtered.map((t) => <TableCard key={t.name} table={t} />)
        )}
      </div>
    </div>
  )
}
