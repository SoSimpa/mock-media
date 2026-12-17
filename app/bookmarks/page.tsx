'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { getApi } from '@/lib/ui-api'
import { useApp, useHoodContent } from '@/components/providers'
import { PostCard } from '@/components/post-card'
import type { PostView, QueryTrace } from '@/lib/ui-types'

export default function BookmarksPage() {
  const { user, authReady, dataVersion, bumpData } = useApp()
  const [posts, setPosts] = useState<PostView[] | null>(null)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [traces, setTraces] = useState<QueryTrace[]>([])
  const [loadingMore, setLoadingMore] = useState(false)

  const load = useCallback(async () => {
    if (!user) {
      setPosts([])
      setNextCursor(null)
      setTraces([])
      return
    }
    const r = await getApi().getBookmarks({ limit: 20 })
    setPosts(r.data)
    setNextCursor(r.next_cursor)
    setTraces(r.trace)
  }, [user])

  useEffect(() => {
    if (!authReady) return
    const t = setTimeout(() => void load(), 0)
    return () => clearTimeout(t)
  }, [authReady, user?.id, dataVersion, load])

  useHoodContent({ page: 'Bookmarks', traces }, [traces])

  async function loadMore() {
    if (!nextCursor || loadingMore) return
    setLoadingMore(true)
    try {
      const r = await getApi().getBookmarks({ limit: 20, cursor: nextCursor })
      setPosts((prev) => [...(prev ?? []), ...r.data])
      setNextCursor(r.next_cursor)
      setTraces(r.trace)
    } finally {
      setLoadingMore(false)
    }
  }

  if (authReady && !user) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <h1 className="text-xl font-bold">Saved posts</h1>
        <p className="mt-2 text-sm text-slate-600">
          <Link href="/login" className="font-medium text-[#18453B] hover:underline">
            Log in
          </Link>{' '}
          to see your bookmarks.
        </p>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Saved</h1>
        <p className="text-sm text-slate-500">Private bookmarks — only you see this list.</p>
      </div>
      {posts === null ? (
        <div className="h-40 animate-pulse rounded-2xl bg-slate-200/70" />
      ) : posts.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-slate-500" data-testid="bookmarks-empty">
          No bookmarks yet. Tap the bookmark icon on a post.
        </p>
      ) : (
        posts.map((p) => (
          <PostCard
            key={p.id + '-' + (p.bookmarked_by_me ? '1' : '0')}
            post={p}
            onChange={(updated) => {
              if (!updated.bookmarked_by_me) {
                setPosts((prev) => (prev ?? []).filter((x) => x.id !== updated.id))
              } else {
                setPosts((prev) => (prev ?? []).map((x) => (x.id === updated.id ? updated : x)))
              }
              bumpData()
            }}
            onDeleted={(id) => setPosts((prev) => (prev ?? []).filter((x) => x.id !== id))}
          />
        ))
      )}
      {nextCursor && (
        <button
          type="button"
          data-testid="bookmarks-load-more"
          disabled={loadingMore}
          onClick={() => void loadMore()}
          className="w-full rounded-xl border border-slate-200 bg-white py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
        >
          {loadingMore ? 'Loading…' : 'Load more'}
        </button>
      )}
    </div>
  )
}
