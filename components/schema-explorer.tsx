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
      className="scroll-mt-24 rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 dark:border-slate-800">
        <div>
          <h2 className="font-mono text-lg font-semibold text-slate-900 dark:text-slate-100">{table.name}</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {table.type}
            {pkCols.length ? ' · PK: ' + pkCols.map((c) => c.name).join(', ') : ''}
            {table.foreignKeys.length ? ' · ' + table.foreignKeys.length + ' FK' + (table.foreignKeys.length === 1 ? '' : 's') : ''}
          </p>
        </div>
        <Link href={'/learn'} className="text-xs font-medium text-[#18453B] hover:underline dark:text-emerald-400">
          Lessons →
        </Link>
      </header>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[480px] text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-950 dark:text-slate-400">
            <tr>
              <th className="px-4 py-2 font-medium">Column</th>
              <th className="px-4 py-2 font-medium">Type</th>
              <th className="px-4 py-2 font-medium">Null</th>
              <th className="px-4 py-2 font-medium">Default</th>
            </tr>
          </thead>
          <tbody>
            {table.columns.map((c) => (
              <tr key={c.name} className="border-t border-slate-100 dark:border-slate-800">
                <td className="px-4 py-1.5 font-mono text-[13px]">
                  {c.name}
                  {c.pk > 0 ? <span className="ml-1 text-[10px] font-sans font-semibold uppercase text-amber-600 dark:text-amber-400">pk</span> : null}
                </td>
                <td className="px-4 py-1.5 font-mono text-[13px] text-slate-600 dark:text-slate-300">{c.type}</td>
                <td className="px-4 py-1.5 text-slate-600 dark:text-slate-300">{c.notnull ? 'NOT NULL' : 'yes'}</td>
                <td className="px-4 py-1.5 font-mono text-[12px] text-slate-500 dark:text-slate-400">{c.dflt_value ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {table.indexes.length > 0 && (
        <div className="border-t border-slate-100 px-4 py-3 dark:border-slate-800">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Indexes</h3>
          <ul className="space-y-1.5 text-sm">
            {table.indexes.map((idx) => (
              <li key={idx.name} className="font-mono text-[13px] text-slate-700 dark:text-slate-200">
                <span className="text-slate-900 dark:text-white">{idx.name}</span>
                <span className="text-slate-500"> ({idx.columns.join(', ')})</span>
                {idx.unique ? <span className="ml-1 text-[10px] font-sans font-semibold uppercase text-sky-600 dark:text-sky-400">unique</span> : null}
                {idx.origin === 'pk' ? <span className="ml-1 text-[10px] font-sans font-semibold uppercase text-amber-600 dark:text-amber-400">pk</span> : null}
              </li>
            ))}
          </ul>
        </div>
      )}

      {table.foreignKeys.length > 0 && (
        <div className="border-t border-slate-100 px-4 py-3 dark:border-slate-800">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Foreign keys</h3>
          <ul className="space-y-1.5 text-sm">
            {table.foreignKeys.map((fk, i) => (
              <li key={i} className="font-mono text-[13px] text-slate-700 dark:text-slate-200">
                <span>{fk.from}</span>
                <span className="text-slate-400"> → </span>
                <a href={`#${fk.table}`} className="text-[#18453B] hover:underline dark:text-emerald-400">
                  {fk.table}.{fk.to}
                </a>
                <span className="ml-2 font-sans text-xs text-slate-500 dark:text-slate-400">
                  ON DELETE {fk.on_delete} · ON UPDATE {fk.on_update}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {table.sql && (
        <details className="border-t border-slate-100 px-4 py-2 dark:border-slate-800">
          <summary className="cursor-pointer text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200">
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
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">Schema explorer</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-600 dark:text-slate-400">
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
            className="w-64 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus-visible:border-[#18453B] focus-visible:ring-2 focus-visible:ring-[#18453B]/25 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </label>
      </div>

      <section id="diagram" className="scroll-mt-24 space-y-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Relationship diagram</h2>
        <SchemaDiagram tables={snapshot.tables} edges={snapshot.edges} />
      </section>

      <nav aria-label="Tables" className="flex flex-wrap gap-2">
        {snapshot.tables.map((t) => (
          <a
            key={t.name}
            href={`#${t.name}`}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-mono text-xs text-slate-700 hover:border-[#18453B] hover:text-[#18453B] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-emerald-500 dark:hover:text-emerald-400"
          >
            {t.name}
          </a>
        ))}
      </nav>

      <div className="space-y-4">
        {filtered.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-slate-500 dark:border-slate-600 dark:text-slate-400">No tables match.</p>
        ) : (
          filtered.map((t) => <TableCard key={t.name} table={t} />)
        )}
      </div>
    </div>
  )
}
