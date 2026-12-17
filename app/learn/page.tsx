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
        <p className="text-sm font-medium text-[#18453B] dark:text-emerald-400">Teach by doing</p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">Guided lessons</h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
          Short tours of the data-engineering ideas Mock Media makes visible — hashing, JWTs, joins, indexes, cascades, and view analytics. Each links into the live app.
        </p>
      </div>
      <ul className="space-y-3">
        {LESSONS.map((lesson, i) => (
          <li key={lesson.slug}>
            <Link
              href={'/learn/' + lesson.slug}
              data-testid={'learn-card-' + lesson.slug}
              className="flex gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-[#18453B]/40 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-emerald-700"
            >
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#18453B]/10 text-[#18453B] dark:bg-emerald-950 dark:text-emerald-300">
                <BookOpen size={18} />
              </span>
              <span className="min-w-0">
                <span className="flex items-center gap-2">
                  <span className="text-xs font-medium text-slate-400">{String(i + 1).padStart(2, '0')}</span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">{lesson.title}</span>
                </span>
                <span className="mt-1 block text-sm text-slate-600 dark:text-slate-400">{lesson.summary}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <p className="text-sm text-slate-500 dark:text-slate-400">
        Prefer the raw catalog?{' '}
        <Link href="/schema" className="font-medium text-[#18453B] hover:underline dark:text-emerald-400">
          Open the schema explorer
        </Link>
        .
      </p>
    </div>
  )
}
