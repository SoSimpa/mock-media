'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { getApi } from '@/lib/ui-api'
import { useApp, useHoodContent } from '@/components/providers'
import { Avatar } from '@/components/ui'
import type { QueryTrace, SuggestedUser } from '@/lib/ui-types'

export function FollowListPage({
  username,
  mode,
}: {
  username: string
  mode: 'followers' | 'following'
}) {
  const { user, authReady, dataVersion, bumpData, setActionTraces, setHoodOpen } = useApp()
  const [users, setUsers] = useState<SuggestedUser[]>([])
  const [traces, setTraces] = useState<QueryTrace[]>([])
  const [missing, setMissing] = useState(false)
  const [busy, setBusy] = useState(true)

  const load = useCallback(async () => {
    setBusy(true)
    try {
      const api = getApi()
      const result = mode === 'followers' ? await api.getFollowers(username) : await api.getFollowing(username)
      setUsers(result.data)
      setTraces(result.trace)
      setMissing(false)
    } catch {
      setMissing(true)
    } finally {
      setBusy(false)
    }
  }, [username, mode])

  useEffect(() => {
    if (!authReady) return
    const t = setTimeout(() => void load(), 0)
    return () => clearTimeout(t)
  }, [authReady, user?.id, dataVersion, load])

  useHoodContent(
    { page: (mode === 'followers' ? 'Followers' : 'Following') + ' @' + username, traces },
    [traces, username, mode],
  )

  async function toggleFollow(u: SuggestedUser) {
    if (!user) return
    const result = await getApi().setFollow(u.username, !u.is_following)
    setActionTraces(result.trace)
    setHoodOpen(true)
    bumpData()
  }

  if (missing) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-border bg-surface p-8 text-center shadow-sm">
        <h1 className="text-xl font-bold">@{username} not found</h1>
        <Link href="/feed" className="mt-3 inline-block text-sm text-[#18453B] hover:underline">
          Back to feed
        </Link>
      </div>
    )
  }

  const title = mode === 'followers' ? 'Followers' : 'Following'

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div>
        <Link href={'/profile/' + username} className="text-sm text-[#18453B] hover:underline">
          ← @{username}
        </Link>
        <h1 className="mt-1 text-2xl font-bold tracking-tight" data-testid="follow-list-title">
          {title}
        </h1>
      </div>
      {busy ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : users.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border p-8 text-center text-muted" data-testid="follow-list-empty">
          No {mode} yet.
        </p>
      ) : (
        <ul className="space-y-2" data-testid="follow-list">
          {users.map((u) => (
            <li key={u.id} className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-3 shadow-sm">
              <Link href={'/profile/' + u.username}>
                <Avatar user={u} size={44} />
              </Link>
              <div className="min-w-0 flex-1">
                <Link href={'/profile/' + u.username} className="font-medium hover:underline">
                  {u.display_name}
                </Link>
                <div className="text-xs text-muted">@{u.username}</div>
              </div>
              {user && user.id !== u.id && (
                <button
                  type="button"
                  data-testid="follow-list-toggle"
                  onClick={() => toggleFollow(u)}
                  className={
                    'rounded-full px-3 py-1 text-xs font-semibold ' +
                    (u.is_following ? 'border border-border text-foreground' : 'bg-foreground text-background')
                  }
                >
                  {u.is_following ? 'Following' : 'Follow'}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
