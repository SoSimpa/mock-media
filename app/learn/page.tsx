import Link from 'next/link'
import { LESSONS } from '@/lib/lessons'
import { BookOpen } from 'lucide-react'

export const metadata = {
  title: 'Guided lessons — Mock Media',
  description: 'Short lessons on hashing, JWTs, joins, indexes, and cascades — linked into the live app.',
}

export default function LearnIndexPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-6" data-testid="learn-index">
      <div>
        <p className="text-sm font-medium text-brand">Teach by doing</p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-foreground">Guided lessons</h1>
        <p className="mt-2 text-sm text-muted">
          Short tours of the data-engineering ideas Mock Media makes visible — hashing, JWTs, joins, indexes, cascades, and view analytics. Each links into the live app.
        </p>
      </div>
      <ul className="space-y-3">
        {LESSONS.map((lesson, i) => (
          <li key={lesson.slug}>
            <Link
              href={'/learn/' + lesson.slug}
              data-testid={'learn-card-' + lesson.slug}
              className="flex gap-4 rounded-2xl border border-border bg-surface p-4 shadow-sm transition hover:border-brand/40"
            >
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand/10 text-brand">
                <BookOpen size={18} />
              </span>
              <span className="min-w-0">
                <span className="flex items-center gap-2">
                  <span className="text-xs font-medium text-muted">{String(i + 1).padStart(2, '0')}</span>
                  <span className="font-semibold text-foreground">{lesson.title}</span>
                </span>
                <span className="mt-1 block text-sm text-muted">{lesson.summary}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <p className="text-sm text-muted">
        Prefer the raw catalog?{' '}
        <Link href="/schema" className="font-medium text-brand hover:underline">
          Open the schema explorer
        </Link>
        .
      </p>
    </div>
  )
}
