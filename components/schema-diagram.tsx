import type { SchemaGraphEdge, SchemaTable } from '@/lib/schema-introspect'

/** Compact SVG relationship diagram from PRAGMA foreign keys. */
export function SchemaDiagram({ tables, edges }: { tables: SchemaTable[]; edges: SchemaGraphEdge[] }) {
  // Prefer core teaching tables near the center; keep the SVG readable.
  const priority = ['users', 'posts', 'comments', 'likes', 'follows', 'notifications', 'messages', 'conversations']
  const names = [
    ...priority.filter((n) => tables.some((t) => t.name === n)),
    ...tables.map((t) => t.name).filter((n) => !priority.includes(n)),
  ].slice(0, 14)

  const width = 720
  const height = 420
  const cx = width / 2
  const cy = height / 2
  const radius = Math.min(width, height) * 0.36
  const pos = new Map(
    names.map((name, i) => {
      const a = (Math.PI * 2 * i) / names.length - Math.PI / 2
      return [name, { x: cx + radius * Math.cos(a), y: cy + radius * Math.sin(a) }] as const
    }),
  )

  const drawn = edges.filter((e) => pos.has(e.fromTable) && pos.has(e.toTable))

  return (
    <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900" data-testid="schema-diagram">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full min-w-[520px]" role="img" aria-label="Table relationship diagram">
        <defs>
          <marker id="fk-arrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
            <path d="M0,0 L6,3 L0,6 Z" className="fill-slate-400 dark:fill-slate-500" />
          </marker>
        </defs>
        {drawn.map((e, i) => {
          const a = pos.get(e.fromTable)!
          const b = pos.get(e.toTable)!
          return (
            <g key={i}>
              <line
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                className="stroke-slate-300 dark:stroke-slate-600"
                strokeWidth={1.25}
                markerEnd="url(#fk-arrow)"
              />
              <title>
                {e.fromTable}.{e.fromColumn} → {e.toTable}.{e.toColumn} (ON DELETE {e.onDelete})
              </title>
            </g>
          )
        })}
        {names.map((name) => {
          const p = pos.get(name)!
          const w = Math.max(64, name.length * 7.2 + 16)
          return (
            <g key={name}>
              <a href={`#${name}`}>
                <rect
                  x={p.x - w / 2}
                  y={p.y - 14}
                  width={w}
                  height={28}
                  rx={8}
                  className="fill-[#18453B] dark:fill-emerald-800"
                />
                <text x={p.x} y={p.y + 4} textAnchor="middle" className="fill-white text-[12px]" style={{ fontFamily: 'var(--font-geist-mono), monospace' }}>
                  {name}
                </text>
              </a>
            </g>
          )
        })}
      </svg>
      <p className="mt-2 px-1 text-xs text-slate-500 dark:text-slate-400">
        Edges come from <code className="font-mono">PRAGMA foreign_key_list</code>. Hover a line for column + ON DELETE action.
        {tables.length > names.length ? ` Showing ${names.length} of ${tables.length} tables.` : null}
      </p>
    </div>
  )
}
