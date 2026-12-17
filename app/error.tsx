'use client'

import { useEffect } from 'react'
import Link from 'next/link'

export default function Error({
  error,
  retry,
}: {
  error: Error & { digest?: string }
  retry: () => void
}) {
  useEffect(() => {
    console.error(error)
  }, [error])

  const message = error.message || 'Something went wrong while rendering this page.'

  return (
    <div className="mx-auto max-w-lg py-16 text-center" data-testid="error-boundary" role="alert">
      <p className="text-sm font-semibold uppercase tracking-wide text-rose-600 dark:text-rose-400">Error</p>
      <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">Could not load this view</h1>
      <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">{message}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <button
          type="button"
          onClick={() => retry()}
          className="rounded-xl bg-[#18453B] px-4 py-2 text-sm font-medium text-white hover:bg-[#12352d] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#18453B]"
        >
          Try again
        </button>
        <Link
          href="/feed"
          className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
        >
          Back to feed
        </Link>
      </div>
    </div>
  )
}
