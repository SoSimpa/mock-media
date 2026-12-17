'use client'

import Link from 'next/link'
import { use, useCallback, useEffect, useState } from 'react'
import { getApi } from '@/lib/ui-api'
import { useApp, useHoodContent } from '@/components/providers'
import { PostCard } from '@/components/post-card'
import type { PostView, QueryTrace } from '@/lib/ui-types'

export default function TagPage({ params }: { params: Promise<{ tag: string }> }) {
  const { tag: rawTag } = use(params)
  const tag = decodeURIComponent(rawTag).replace(/^#/, '').toLowerCase()
  const { authReady, user, dataVersion } = useApp()
  const [posts, setPosts] = useState<PostView[]>([])
  const [traces, setTraces] = useState<QueryTrace[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(
    async (cursor?: string | null) => {
      setBusy(true)
      setError(null)
      try {
        const result = await getApi().getHashtagPosts(tag, { limit: 20, cursor: cursor ?? null })
        setPosts((prev) => (cursor ? [...prev, ...result.data] : result.data))
        setNextCursor(result.next_cursor)
        setTraces(result.trace)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not load hashtag.')
      } finally {
        setBusy(false)
      }
    },
    [tag],
  )

  useEffect(() => {
    if (!authReady) return
    const t = setTimeout(() => void load(null), 0)
    return () => clearTimeout(t)
  }, [authReady, user?.id, dataVersion, load])

  useHoodContent({ page: 'Tag #' + tag, traces }, [traces, tag])

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div>
        <Link href="/search" className="text-sm text-[#18453B] hover:underline">
          ← Search
        </Link>
        <h1 className="mt-1 text-2xl font-bold tracking-tight" data-testid="hashtag-title">
          #{tag}
        </h1>
        <p className="text-sm text-slate-500">
          Posts tagged with this hashtag — keyset-paged via <code className="text-xs">post_hashtags</code>.
        </p>
      </div>
      {error && (
        <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
          {error}
        </p>
      )}
      {posts.map((p) => (
        <PostCard key={p.id + '-' + (p.edited_at ?? '')} post={p} />
      ))}
      {!busy && posts.length === 0 && !error && (
        <p className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-slate-500">
          No posts with #{tag} yet.
        </p>
      )}
      {nextCursor && (
        <button
          type="button"
          data-testid="hashtag-load-more"
          disabled={busy}
          onClick={() => void load(nextCursor)}
          className="w-full rounded-2xl border border-slate-200 bg-white py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
        >
          {busy ? 'Loading…' : 'Load more'}
        </button>
      )}
    </div>
  )
}
