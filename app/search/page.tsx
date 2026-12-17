'use client'

import Link from 'next/link'
import { Suspense, useCallback, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { getApi } from '@/lib/ui-api'
import { useApp, useHoodContent } from '@/components/providers'
import { PostCard } from '@/components/post-card'
import { Avatar } from '@/components/ui'
import type { HashtagView, PostView, QueryTrace, SuggestedUser } from '@/lib/ui-types'

function SearchInner({ initialQ }: { initialQ: string }) {
  const router = useRouter()
  const { authReady, bumpData, setActionTraces, setHoodOpen, user } = useApp()
  const [q, setQ] = useState(initialQ)
  const submitted = initialQ
  const [users, setUsers] = useState<SuggestedUser[]>([])
  const [posts, setPosts] = useState<PostView[]>([])
  const [hashtags, setHashtags] = useState<HashtagView[]>([])
  const [ftsQuery, setFtsQuery] = useState<string | null>(null)
  const [traces, setTraces] = useState<QueryTrace[]>([])
  const [trending, setTrending] = useState<HashtagView[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const runSearch = useCallback(async (query: string) => {
    const api = getApi()
    setBusy(true)
    setError(null)
    try {
      if (!query.trim()) {
        const trend = await api.trendingHashtags(12)
        setUsers([])
        setPosts([])
        setHashtags([])
        setFtsQuery(null)
        setTrending(trend.data)
        setTraces(trend.trace)
      } else {
        const [result, trend] = await Promise.all([api.search(query, 'all'), api.trendingHashtags(8)])
        setUsers(result.data.users)
        setPosts(result.data.posts)
        setHashtags(result.data.hashtags)
        setFtsQuery(result.fts_query)
        setTraces(result.trace)
        setTrending(trend.data)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Search failed.')
    } finally {
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    if (!authReady) return
    const t = setTimeout(() => void runSearch(submitted), 0)
    return () => clearTimeout(t)
  }, [authReady, submitted, runSearch])

  useHoodContent(
    {
      page: 'Search',
      traces: [
        ...traces,
        ...(ftsQuery
          ? [
              {
                label: 'FTS5 query (sanitized)',
                sql: '-- Client q → safe FTS expression bound as @q\n-- MATCH @q',
                params: { q: ftsQuery, client_q: submitted },
                columns: ['fts_query'],
                rows: [{ fts_query: ftsQuery }],
                note: 'Special FTS operators are stripped; tokens become prefix terms joined with AND.',
              } satisfies QueryTrace,
            ]
          : []),
      ],
    },
    [traces, ftsQuery, submitted],
  )

  function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    const next = q.trim()
    router.replace(next ? '/search?q=' + encodeURIComponent(next) : '/search')
  }

  async function toggleFollow(u: SuggestedUser) {
    if (!user) return
    const result = await getApi().setFollow(u.username, !u.is_following)
    setActionTraces(result.trace)
    setHoodOpen(true)
    bumpData()
    void runSearch(submitted)
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Search</h1>
        <p className="text-sm text-slate-500">SQLite FTS5 over users, posts, and hashtags. Under the Hood shows the MATCH query.</p>
      </div>

      <form onSubmit={onSubmit} className="flex gap-2" data-testid="search-form">
        <input
          name="q"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search users, posts, #hashtags…"
          className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm shadow-sm outline-none focus:border-[#18453B]"
          data-testid="search-input"
        />
        <button
          type="submit"
          className="rounded-xl bg-[#18453B] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#12352d]"
          data-testid="search-submit"
        >
          Search
        </button>
      </form>

      {ftsQuery && (
        <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-600" data-testid="fts-query">
          FTS: {ftsQuery}
        </p>
      )}

      {error && (
        <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
          {error}
        </p>
      )}

      {busy && <p className="text-sm text-slate-500">Searching…</p>}

      {!submitted.trim() ? (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Trending hashtags</h2>
          <ul className="flex flex-wrap gap-2" data-testid="search-trending">
            {trending.map((h) => (
              <li key={h.id}>
                <button
                  type="button"
                  onClick={() => {
                    const next = '#' + h.tag
                    router.replace('/search?q=' + encodeURIComponent(next))
                  }}
                  className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-[#18453B] hover:bg-slate-50"
                >
                  #{h.tag} · {h.post_count}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <>
          <section className="space-y-3" data-testid="search-users">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">People ({users.length})</h2>
            {users.length === 0 ? (
              <p className="text-sm text-slate-500">No users matched.</p>
            ) : (
              <ul className="space-y-2">
                {users.map((u) => (
                  <li key={u.id} className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
                    <Link href={'/profile/' + u.username}>
                      <Avatar user={u} size={40} />
                    </Link>
                    <div className="min-w-0 flex-1">
                      <Link href={'/profile/' + u.username} className="font-medium hover:underline">
                        {u.display_name}
                      </Link>
                      <div className="text-xs text-slate-500">@{u.username}</div>
                    </div>
                    {user && user.id !== u.id && (
                      <button
                        type="button"
                        onClick={() => toggleFollow(u)}
                        className={
                          'rounded-full px-3 py-1 text-xs font-semibold ' +
                          (u.is_following ? 'border border-slate-200' : 'bg-slate-900 text-white')
                        }
                      >
                        {u.is_following ? 'Following' : 'Follow'}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="space-y-3" data-testid="search-hashtags">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Hashtags ({hashtags.length})</h2>
            {hashtags.length === 0 ? (
              <p className="text-sm text-slate-500">No hashtags matched.</p>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {hashtags.map((h) => (
                  <li key={h.id} className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-sm">
                    <Link href={'/hashtag/' + encodeURIComponent(h.tag)} className="font-medium text-[#18453B] hover:underline">
                      #{h.tag}
                    </Link>
                    <span className="ml-2 text-xs text-slate-500">{h.post_count} posts</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="space-y-3" data-testid="search-posts">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Posts ({posts.length})</h2>
            {posts.length === 0 ? (
              <p className="text-sm text-slate-500">No posts matched.</p>
            ) : (
              posts.map((p) => <PostCard key={p.id} post={p} />)
            )}
          </section>
        </>
      )}
    </div>
  )
}

function SearchParamsGate() {
  const searchParams = useSearchParams()
  const initialQ = searchParams.get('q') ?? ''
  return <SearchInner key={initialQ} initialQ={initialQ} />
}

export default function SearchPage() {
  return (
    <Suspense fallback={<div className="mx-auto max-w-3xl p-8 text-sm text-slate-500">Loading search…</div>}>
      <SearchParamsGate />
    </Suspense>
  )
}
