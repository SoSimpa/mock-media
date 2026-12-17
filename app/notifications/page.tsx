'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { getApi } from '@/lib/ui-api'
import { useApp, useHoodContent } from '@/components/providers'
import { Avatar } from '@/components/ui'
import type { NotificationView, QueryTrace } from '@/lib/ui-types'

function labelFor(n: NotificationView): string {
  switch (n.type) {
    case 'like':
      return 'liked your post'
    case 'follow':
      return 'followed you'
    case 'comment':
      return 'replied to your post'
    case 'mention':
      return 'mentioned you'
    case 'repost':
      return 'reposted your post'
    case 'quote':
      return 'quoted your post'
    case 'message':
      return 'sent you a message'
    default:
      return 'notified you'
  }
}

export default function NotificationsPage() {
  const { user, authReady, dataVersion, bumpData, setActionTraces, setHoodOpen } = useApp()
  const [items, setItems] = useState<NotificationView[] | null>(null)
  const [unread, setUnread] = useState(0)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [traces, setTraces] = useState<QueryTrace[]>([])
  const [error, setError] = useState<string | null>(null)
  const [marking, setMarking] = useState(false)

  const load = useCallback(async () => {
    if (!user) {
      setItems([])
      setUnread(0)
      setNextCursor(null)
      return
    }
    try {
      const r = await getApi().getNotifications({ limit: 20 })
      setItems(r.data)
      setUnread(r.unread_count)
      setNextCursor(r.next_cursor)
      setTraces(r.trace)
      setError(null)
    } catch (err) {
      setItems([])
      setError(err instanceof Error ? err.message : 'Could not load notifications.')
    }
  }, [user])

  useEffect(() => {
    if (!authReady) return
    const t = setTimeout(() => void load(), 0)
    return () => clearTimeout(t)
  }, [authReady, user?.id, dataVersion, load])

  useHoodContent({ page: 'Notifications', traces }, [traces])

  async function markAllRead() {
    setMarking(true)
    try {
      const r = await getApi().markNotificationsRead()
      setActionTraces(r.trace)
      setHoodOpen(true)
      setUnread(r.unread_count)
      setItems((prev) =>
        (prev ?? []).map((n) => (n.read_at ? n : { ...n, read_at: new Date().toISOString() })),
      )
      bumpData()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not mark as read.')
    } finally {
      setMarking(false)
    }
  }

  async function loadMore() {
    if (!nextCursor) return
    try {
      const r = await getApi().getNotifications({ limit: 20, cursor: nextCursor })
      setItems((prev) => [...(prev ?? []), ...r.data])
      setNextCursor(r.next_cursor)
      setUnread(r.unread_count)
      setTraces(r.trace)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load more.')
    }
  }

  if (authReady && !user) {
    return (
      <div className="mx-auto max-w-xl space-y-4 rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <h1 className="text-xl font-bold">Notifications</h1>
        <p className="text-sm text-slate-500">Log in to see likes, replies, follows, and @mentions.</p>
        <Link href="/login" className="inline-block rounded-full bg-[#18453B] px-4 py-2 text-sm font-semibold text-white">
          Log in
        </Link>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Notifications</h1>
          <p className="text-sm text-slate-500">
            {unread} unread · updates on refresh / navigation (no realtime push)
          </p>
        </div>
        <button
          type="button"
          data-testid="mark-all-read"
          disabled={marking || unread === 0}
          onClick={() => void markAllRead()}
          className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-50 disabled:opacity-40"
        >
          Mark all read
        </button>
      </div>

      {error && (
        <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
          {error}
        </p>
      )}

      {items === null ? (
        <div className="space-y-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-16 animate-pulse rounded-2xl bg-slate-200/70" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-slate-500">No notifications yet.</p>
      ) : (
        <ul className="space-y-2" data-testid="notifications-list">
          {items.map((n) => {
            const href =
              n.type === 'message'
                ? '/messages'
                : n.post_id
                  ? '/post/' + n.post_id
                  : '/profile/' + n.actor.username
            return (
              <li key={n.id}>
                <Link
                  href={href}
                  data-testid="notification-row"
                  data-read={n.read_at ? '1' : '0'}
                  className={
                    'flex items-start gap-3 rounded-2xl border p-3 shadow-sm transition hover:border-slate-300 ' +
                    (n.read_at ? 'border-slate-200 bg-white' : 'border-[#18453B]/30 bg-[#18453B]/5')
                  }
                >
                  <Avatar user={n.actor} size={40} />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm">
                      <span className="font-semibold">{n.actor.display_name}</span>{' '}
                      <span className="text-slate-600">{labelFor(n)}</span>
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      @{n.actor.username} · {new Date(n.created_at).toLocaleString()} · {n.type}
                      {!n.read_at && <span className="ml-2 font-semibold text-[#18453B]">new</span>}
                    </p>
                  </div>
                </Link>
              </li>
            )
          })}
        </ul>
      )}

      {nextCursor && (
        <button
          type="button"
          data-testid="notifications-load-more"
          onClick={() => void loadMore()}
          className="mx-auto block rounded-full border border-slate-200 bg-white px-4 py-2 text-sm font-medium"
        >
          Load more
        </button>
      )}
    </div>
  )
}
