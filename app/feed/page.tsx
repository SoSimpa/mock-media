'use client'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { getApi } from '@/lib/ui-api'
import { useApp, useHoodContent } from '@/components/providers'
import { PostCard } from '@/components/post-card'
import { Composer } from '@/components/composer'
import { Avatar } from '@/components/ui'
import type { FeedTab, PostView, QueryTrace, SuggestedUser } from '@/lib/ui-types'

export default function FeedPage() {
  const { user, authReady, dataVersion, bumpData, setActionTraces, setHoodOpen } = useApp()
  const defaultTab: FeedTab = user ? 'following' : 'for_you'
  const [tabChoice, setTabChoice] = useState<{ userKey: string; tab: FeedTab } | null>(null)
  const userKey = user ? String(user.id) : 'guest'
  const tab: FeedTab = tabChoice?.userKey === userKey ? tabChoice.tab : defaultTab
  const [posts, setPosts] = useState<PostView[] | null>(null)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [traces, setTraces] = useState<QueryTrace[]>([])
  const [people, setPeople] = useState<SuggestedUser[]>([])
  const [usersTrace, setUsersTrace] = useState<QueryTrace | null>(null)
  const [trending, setTrending] = useState<{ tag: string; post_count: number }[]>([])
  const [trendingTrace, setTrendingTrace] = useState<QueryTrace | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  const loadingMoreRef = useRef(false)

  const load = useCallback(async (activeTab: FeedTab) => {
    const api = getApi()
    try {
      const [feed, list, users, trend] = await Promise.all([
        api.getFeed({ limit: 10, tab: activeTab }),
        api.listUsers(),
        api.inspectUsersTable(),
        api.trendingHashtags(8),
      ])
      setPosts(feed.data)
      setNextCursor(feed.next_cursor)
      setTraces(feed.trace)
      setPeople(list.data)
      setUsersTrace(users)
      setTrending(trend.data.map((h) => ({ tag: h.tag, post_count: h.post_count })))
      setTrendingTrace(trend.trace[0] ?? null)
      setLoadError(null)
    } catch (err) {
      setPosts([])
      setNextCursor(null)
      setLoadError(err instanceof Error ? err.message : 'Could not load the feed.')
    }
  }, [])

  useEffect(() => {
    if (!authReady) return
    const t = setTimeout(() => void load(tab), 0)
    return () => clearTimeout(t)
  }, [authReady, user?.id, dataVersion, tab, load])

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingMoreRef.current) return
    loadingMoreRef.current = true
    setLoadingMore(true)
    try {
      const feed = await getApi().getFeed({ limit: 10, cursor: nextCursor, tab })
      setPosts((prev) => [...(prev ?? []), ...feed.data])
      setNextCursor(feed.next_cursor)
      setTraces(feed.trace)
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load more posts.')
    } finally {
      loadingMoreRef.current = false
      setLoadingMore(false)
    }
  }, [nextCursor, tab])

  useEffect(() => {
    const el = sentinelRef.current
    if (!el || !nextCursor) return
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadMore()
      },
      { rootMargin: '200px' },
    )
    obs.observe(el)
    return () => obs.disconnect()
  }, [nextCursor, loadMore, posts?.length])

  useHoodContent(
    {
      page: 'Feed',
      traces: [...traces, ...(trendingTrace ? [trendingTrace] : []), ...(usersTrace ? [usersTrace] : [])],
    },
    [traces, trendingTrace, usersTrace],
  )

  async function toggleFollow(u: SuggestedUser) {
    if (!user) return
    const result = await getApi().setFollow(u.username, !u.is_following)
    setActionTraces(result.trace)
    setHoodOpen(true)
    bumpData()
  }

  function switchTab(next: FeedTab) {
    if (next === tab) return
    setPosts(null)
    setNextCursor(null)
    setTabChoice({ userKey, tab: next })
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Home feed</h1>
            <p className="text-sm text-slate-500">
              {tab === 'following'
                ? 'Posts from people you follow, plus your own — keyset-paged.'
                : 'Ranked discovery — engagement, affinity, time decay (see Under the Hood).'}
            </p>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Feed tabs"
          className="flex gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-sm dark:border-slate-700 dark:bg-slate-900"
          data-testid="feed-tabs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'following'}
            data-testid="feed-tab-following"
            disabled={!user}
            title={user ? undefined : 'Log in to see Following'}
            onClick={() => switchTab('following')}
            className={
              'flex-1 rounded-lg px-3 py-2 text-sm font-semibold transition ' +
              (tab === 'following' ? 'bg-[#18453B] text-white' : 'text-slate-600 hover:bg-slate-50 disabled:opacity-40')
            }
          >
            Following
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'for_you'}
            data-testid="feed-tab-for-you"
            onClick={() => switchTab('for_you')}
            className={
              'flex-1 rounded-lg px-3 py-2 text-sm font-semibold transition ' +
              (tab === 'for_you' ? 'bg-[#18453B] text-white' : 'text-slate-600 hover:bg-slate-50')
            }
          >
            For you
          </button>
        </div>

        {user ? (
          <Composer onPosted={() => bumpData()} />
        ) : (
          authReady && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm shadow-sm dark:border-slate-700 dark:bg-slate-900">
              <span>You are browsing as a guest.</span>
              <span className="flex gap-2">
                <Link href="/login" className="rounded-full border border-slate-200 px-3 py-1.5 font-medium hover:bg-slate-50 dark:border-slate-600 dark:hover:bg-slate-800">
                  Log in
                </Link>
                <Link href="/signup" className="rounded-full bg-[#18453B] px-3 py-1.5 font-medium text-white">
                  Sign up
                </Link>
              </span>
            </div>
          )
        )}
        {loadError && (
          <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
            {loadError}
          </p>
        )}
        {posts === null ? (
          <div className="space-y-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-28 animate-pulse rounded-2xl bg-slate-200/70" />
            ))}
          </div>
        ) : posts.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-slate-500">
            {tab === 'following' ? 'No posts from people you follow yet. Try For you, or follow someone.' : 'No posts yet.'}
          </p>
        ) : (
          <>
            {posts.map((p) => (
              <PostCard
                key={p.id + '-' + p.like_count + '-' + String(p.liked_by_me)}
                post={p}
                showRankWhy={tab === 'for_you'}
                onDeleted={(id) => setPosts((prev) => (prev ?? []).filter((x) => x.id !== id))}
              />
            ))}
            <div ref={sentinelRef} className="h-8" data-testid="feed-load-more-sentinel" />
            {loadingMore && <p className="text-center text-sm text-slate-500">Loading more…</p>}
            {!nextCursor && posts.length > 0 && (
              <p className="text-center text-xs text-slate-400" data-testid="feed-end">
                End of feed
              </p>
            )}
            {nextCursor && (
              <button
                type="button"
                data-testid="feed-load-more"
                onClick={() => void loadMore()}
                disabled={loadingMore}
                className="mx-auto block rounded-full border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Load more
              </button>
            )}
          </>
        )}
      </div>

      <aside className="space-y-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900">
          <h2 className="text-sm font-semibold">Trending hashtags</h2>
          <ul className="mt-3 space-y-2" data-testid="trending-hashtags">
            {trending.length === 0 ? (
              <li className="text-xs text-slate-500">No hashtags yet.</li>
            ) : (
              trending.map((h) => (
                <li key={h.tag}>
                  <Link href={'/tags/' + encodeURIComponent(h.tag)} className="flex items-center justify-between text-sm hover:underline">
                    <span className="font-medium text-[#18453B]">#{h.tag}</span>
                    <span className="text-xs text-slate-500">{h.post_count} posts</span>
                  </Link>
                </li>
              ))
            )}
          </ul>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900">
          <h2 className="text-sm font-semibold">Who to follow</h2>
          <ul className="mt-3 space-y-3">
            {people.slice(0, 6).map((u) => (
              <li key={u.id} className="flex items-center gap-2.5">
                <Link href={'/profile/' + u.username}>
                  <Avatar user={u} size={36} />
                </Link>
                <div className="min-w-0 flex-1">
                  <Link href={'/profile/' + u.username} className="block truncate text-sm font-medium hover:underline">
                    {u.display_name}
                  </Link>
                  <div className="truncate text-xs text-slate-500">
                    @{u.username} · {u.follower_count} followers
                  </div>
                </div>
                {user && (
                  <button
                    type="button"
                    onClick={() => toggleFollow(u)}
                    className={
                      'rounded-full px-3 py-1 text-xs font-semibold ' +
                      (u.is_following
                        ? 'border border-slate-200 text-slate-600 hover:border-rose-300 hover:text-rose-600'
                        : 'bg-slate-900 text-white hover:bg-slate-700')
                    }
                  >
                    {u.is_following ? 'Following' : 'Follow'}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs leading-5 text-slate-600 shadow-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
          <div className="mb-1 text-sm font-semibold text-slate-900 dark:text-slate-50">How this feed is built</div>
          Following joins <code>follows</code> (chrono keyset). For you scores posts from{' '}
          <code>post_stats_lifetime</code> + <code>user_interest</code>, freezes a ranked snapshot, then pages by
          position. Open <b>Under the Hood</b> for ranking SQL and “Why am I seeing this?” on each card.
        </div>
      </aside>
    </div>
  )
}
