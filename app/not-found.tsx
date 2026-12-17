import Link from 'next/link'

export default function NotFound() {
  return (
    <div className="mx-auto max-w-lg py-16 text-center" data-testid="not-found">
      <p className="text-sm font-semibold uppercase tracking-wide text-[#18453B] dark:text-emerald-400">404</p>
      <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">Page not found</h1>
      <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
        That route is not in this mock app. Try the feed, a guided lesson, or the schema explorer.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <Link
          href="/feed"
          className="rounded-xl bg-[#18453B] px-4 py-2 text-sm font-medium text-white hover:bg-[#12352d] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#18453B]"
        >
          Home feed
        </Link>
        <Link
          href="/learn"
          className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          Lessons
        </Link>
        <Link
          href="/schema"
          className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          Schema
        </Link>
      </div>
    </div>
  )
}
