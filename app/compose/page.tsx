'use client'

import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { Suspense, useEffect, useState } from 'react'
import { useApp, useHoodContent } from '@/components/providers'
import { Composer } from '@/components/composer'
import { getApi } from '@/lib/ui-api'
import type { PostView } from '@/lib/ui-types'

function ComposeInner() {
  const { user, authReady, bumpData } = useApp()
  const router = useRouter()
  const search = useSearchParams()
  const quoteIdRaw = search.get('quote')
  const quoteId =
    quoteIdRaw && /^[1-9]\d{0,15}$/.test(quoteIdRaw) ? Number(quoteIdRaw) : null
  const [quoteOf, setQuoteOf] = useState<PostView | null>(null)

  useEffect(() => {
    if (quoteId === null) return
    let cancelled = false
    void getApi()
      .getPost(quoteId)
      .then((r) => {
        if (!cancelled) setQuoteOf(r.data)
      })
      .catch(() => {
        if (!cancelled) setQuoteOf(null)
      })
    return () => {
      cancelled = true
    }
  }, [quoteId])

  const activeQuote = quoteId === null ? null : quoteOf

  useHoodContent(
    {
      page: 'Compose',
      traces: [
        {
          label: 'Insert a new post',
          sql:
            'INSERT INTO posts (author_id, body, media_path, media_mime, quote_of_post_id)\n' +
            'VALUES (?, ?, ?, ?, ?);  -- author_id from JWT sub; media from local uploads/',
          columns: [],
          rows: [],
          note: 'CHECK constraints enforce 1-280 characters and safe media paths. Quotes set quote_of_post_id.',
        },
      ],
    },
    [],
  )

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="text-2xl font-bold tracking-tight">{activeQuote ? 'Quote post' : 'New post'}</h1>
      {authReady && !user ? (
        <p className="rounded-2xl border border-border bg-surface p-6 text-sm shadow-sm">
          <Link href="/login" className="font-medium text-[#18453B] hover:underline">
            Log in
          </Link>{' '}
          to write a post.
        </p>
      ) : (
        <Composer
          autoFocus
          quoteOf={activeQuote}
          onClearQuote={() => {
            setQuoteOf(null)
            router.replace('/compose')
          }}
          onPosted={() => {
            bumpData()
            router.push('/feed')
          }}
        />
      )}
    </div>
  )
}

export default function ComposePage() {
  return (
    <Suspense fallback={<div className="mx-auto max-w-2xl h-40 animate-pulse rounded-2xl bg-surface-muted" />}>
      <ComposeInner />
    </Suspense>
  )
}
