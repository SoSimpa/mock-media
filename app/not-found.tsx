import Link from 'next/link'

export default function NotFound() {
  return (
    <div className="mx-auto max-w-lg py-16 text-center" data-testid="not-found">
      <p className="text-sm font-semibold uppercase tracking-wide text-brand">404</p>
      <h1 className="mt-2 text-2xl font-bold tracking-tight text-foreground">Page not found</h1>
      <p className="mt-2 text-sm text-muted">
        That route is not in this mock app. Try the feed, a guided lesson, or the schema explorer.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <Link
          href="/feed"
          className="rounded-xl bg-[#18453B] px-4 py-2 text-sm font-medium text-white hover:bg-[#12352d] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
        >
          Home feed
        </Link>
        <Link
          href="/learn"
          className="rounded-xl border border-border bg-surface px-4 py-2 text-sm font-medium text-foreground hover:bg-surface-muted"
        >
          Lessons
        </Link>
        <Link
          href="/schema"
          className="rounded-xl border border-border bg-surface px-4 py-2 text-sm font-medium text-foreground hover:bg-surface-muted"
        >
          Schema
        </Link>
      </div>
    </div>
  )
}
