import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getLesson, lessonSlugs, LESSONS } from '@/lib/lessons'
import { ArrowLeft, ArrowRight, ExternalLink } from 'lucide-react'
import { LearnHood } from '@/components/learn-hood'

export function generateStaticParams() {
  return lessonSlugs().map((slug) => ({ slug }))
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const lesson = getLesson(slug)
  if (!lesson) return { title: 'Lesson — Mock Media' }
  return { title: lesson.title + ' — Mock Media', description: lesson.summary }
}

export default async function LessonPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const lesson = getLesson(slug)
  if (!lesson) notFound()

  const idx = LESSONS.findIndex((l) => l.slug === slug)
  const prev = idx > 0 ? LESSONS[idx - 1] : null
  const next = idx < LESSONS.length - 1 ? LESSONS[idx + 1] : null

  return (
    <article className="mx-auto max-w-3xl space-y-6" data-testid={'lesson-' + lesson.slug}>
      <LearnHood title={lesson.title} />
      <div>
        <Link href="/learn" className="inline-flex items-center gap-1 text-sm font-medium text-muted hover:text-brand">
          <ArrowLeft size={14} /> All lessons
        </Link>
        <h1 className="mt-3 text-2xl font-bold tracking-tight text-foreground">{lesson.title}</h1>
        <p className="mt-2 text-base text-muted">{lesson.summary}</p>
      </div>

      <div className="space-y-4 text-[15px] leading-7 text-foreground">
        {lesson.paragraphs.map((p, i) => (
          <p key={i}>{p}</p>
        ))}
      </div>

      <section className="rounded-2xl border border-border bg-surface p-5">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Try it in the live app</h2>
        <ul className="mt-3 space-y-3">
          {lesson.tryIt.map((step) => (
            <li key={step.href + step.label} className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <Link href={step.href} className="inline-flex items-center gap-1.5 font-medium text-brand hover:underline">
                  {step.label} <ExternalLink size={14} />
                </Link>
                {step.note ? <p className="mt-0.5 text-sm text-muted">{step.note}</p> : null}
              </div>
            </li>
          ))}
        </ul>
      </section>

      {lesson.tables.length > 0 && (
        <section>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Related tables</h2>
          <div className="mt-2 flex flex-wrap gap-2">
            {lesson.tables.map((t) => (
              <Link
                key={t}
                href={'/schema#' + t}
                className="rounded-lg border border-border bg-surface px-2.5 py-1 font-mono text-xs text-foreground hover:border-[#18453B]"
              >
                {t}
              </Link>
            ))}
          </div>
        </section>
      )}

      <nav className="flex items-center justify-between gap-3 border-t border-border pt-4">
        {prev ? (
          <Link href={'/learn/' + prev.slug} className="inline-flex items-center gap-1 text-sm font-medium text-muted hover:text-brand">
            <ArrowLeft size={14} /> {prev.title}
          </Link>
        ) : (
          <span />
        )}
        {next ? (
          <Link href={'/learn/' + next.slug} className="inline-flex items-center gap-1 text-sm font-medium text-muted hover:text-brand">
            {next.title} <ArrowRight size={14} />
          </Link>
        ) : (
          <span />
        )}
      </nav>
    </article>
  )
}
