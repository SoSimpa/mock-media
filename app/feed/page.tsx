'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { getApi } from '@/lib/ui-api'
import { useApp, useHoodContent } from '@/components/providers'
import { PostCard } from '@/components/post-card'
import { Composer } from '@/components/composer'
import { Avatar } from '@/components/ui'
import type { PostView, QueryTrace, SuggestedUser } from '@/lib/ui-types'

export default function FeedPage() {
  const { user, authReady, dataVersion, bumpData, setActionTraces, setHoodOpen } = useApp()
  const [posts, setPosts] = useState<PostView[] | null>(null)
  const [traces, setTraces] = useState<QueryTrace[]>([])
  const [people, setPeople] = useState<SuggestedUser[]>([])
  const [usersTrace, setUsersTrace] = useState<QueryTrace | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const api = getApi()
    try {
      const [feed, list, users] = await Promise.all([api.getFeed(), api.listUsers(), api.inspectUsersTable()])
      setPosts(feed.data)
      setTraces(feed.trace)
      setPeople(list.data)
      setUsersTrace(users)
      setLoadError(null)
    } catch (err) {
      setPosts([])
      setLoadError(err instanceof Error ? err.message : 'Could not load the feed.')
    }
  }, [])

  useEffect(() => {
    if (!authReady) return
    const t = setTimeout(() => void load(), 0)
    return () => clearTimeout(t)
  }, [authReady, user?.id, dataVersion, load])

  useHoodContent(
    { page: 'Feed', traces: [...traces, ...(usersTrace ? [usersTrace] : [])] },
    [traces, usersTrace],
  )

  async function toggleFollow(u: SuggestedUser) {
    if (!user) return
    const result = await getApi().setFollow(u.username, !u.is_following)
    setActionTraces(result.trace)
    setHoodOpen(true)
    bumpData()
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="space-y-4">
        <div className="flex items-end justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Home feed</h1>
            <p className="text-sm text-slate-500">
              {user ? 'Posts from people you follow, plus your own.' : 'Public posts. Log in to get a feed built from who you follow.'}
            </p>
          </div>
        </div>
        {user ? (
          <Composer onPosted={() => bumpData()} />
        ) : (
          authReady && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm shadow-sm">
              <span>You are browsing as a guest.</span>
              <span className="flex gap-2">
                <Link href="/login" className="rounded-full border border-slate-200 px-3 py-1.5 font-medium hover:bg-slate-50">Log in</Link>
                <Link href="/signup" className="rounded-full bg-[#18453B] px-3 py-1.5 font-medium text-white">Sign up</Link>
              </span>
            </div>
          )
        )}
        {loadError && <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">{loadError}</p>}
        {posts === null ? (
          <div className="space-y-3">{[0, 1, 2].map((i) => <div key={i} className="h-28 animate-pulse rounded-2xl bg-slate-200/70" />)}</div>
        ) : posts.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-slate-500">No posts yet.</p>
        ) : (
          posts.map((p) => <PostCard key={p.id + '-' + p.like_count + '-' + String(p.liked_by_me)} post={p} onDeleted={(id) => setPosts((prev) => (prev ?? []).filter((x) => x.id !== id))} />)
        )}
      </div>

      <aside className="space-y-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="text-sm font-semibold">Who to follow</h2>
          <ul className="mt-3 space-y-3">
            {people.slice(0, 6).map((u) => (
              <li key={u.id} className="flex items-center gap-2.5">
                <Link href={'/profile/' + u.username}><Avatar user={u} size={36} /></Link>
                <div className="min-w-0 flex-1">
                  <Link href={'/profile/' + u.username} className="block truncate text-sm font-medium hover:underline">{u.display_name}</Link>
                  <div className="truncate text-xs text-slate-500">@{u.username} · {u.follower_count} followers</div>
                </div>
                {user && (
                  <button
                    type="button"
                    onClick={() => toggleFollow(u)}
                    className={'rounded-full px-3 py-1 text-xs font-semibold ' + (u.is_following ? 'border border-slate-200 text-slate-600 hover:border-rose-300 hover:text-rose-600' : 'bg-slate-900 text-white hover:bg-slate-700')}
                  >
                    {u.is_following ? 'Following' : 'Follow'}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs leading-5 text-slate-600 shadow-sm">
          <div className="mb-1 text-sm font-semibold text-slate-900">How this feed is built</div>
          The feed is a relational query: <code>posts</code> joined to <code>users</code> for authors, filtered by the <code>follows</code> table,
          with like and comment counts computed by correlated <code>COUNT(*)</code> subqueries. Open <b>Under the Hood</b> to see the SQL and rows.
        </div>
      </aside>
    </div>
  )
}
