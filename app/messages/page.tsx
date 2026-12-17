'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useState } from 'react'
import { getApi } from '@/lib/ui-api'
import { useApp, useHoodContent } from '@/components/providers'
import { Avatar } from '@/components/ui'
import type { ConversationView, QueryTrace } from '@/lib/ui-types'

export default function MessagesPage() {
  const { user, authReady, dataVersion, setActionTraces, setHoodOpen } = useApp()
  const router = useRouter()
  const [items, setItems] = useState<ConversationView[] | null>(null)
  const [traces, setTraces] = useState<QueryTrace[]>([])
  const [error, setError] = useState<string | null>(null)
  const [username, setUsername] = useState('')
  const [starting, setStarting] = useState(false)

  const load = useCallback(async () => {
    if (!user) {
      setItems([])
      setTraces([])
      return
    }
    try {
      const r = await getApi().getConversations()
      setItems(r.data)
      setTraces(r.trace)
      setError(null)
    } catch (err) {
      setItems([])
      setError(err instanceof Error ? err.message : 'Could not load messages.')
    }
  }, [user])

  useEffect(() => {
    if (!authReady) return
    const t = setTimeout(() => void load(), 0)
    return () => clearTimeout(t)
  }, [authReady, user?.id, dataVersion, load])

  useHoodContent({ page: 'Messages', traces }, [traces])

  async function startChat(e: React.FormEvent) {
    e.preventDefault()
    const u = username.trim().replace(/^@/, '').toLowerCase()
    if (!u || starting) return
    setStarting(true)
    setError(null)
    try {
      const r = await getApi().openConversation(u)
      setActionTraces(r.trace)
      setHoodOpen(true)
      router.push('/messages/' + r.conversation.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start conversation.')
    } finally {
      setStarting(false)
    }
  }

  if (authReady && !user) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <h1 className="text-xl font-bold">Messages</h1>
        <p className="mt-2 text-sm text-slate-600">
          <Link href="/login" className="font-medium text-[#18453B] hover:underline">
            Log in
          </Link>{' '}
          to send direct messages.
        </p>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Messages</h1>
        <p className="text-sm text-slate-500">1:1 DMs · refresh to poll (no realtime push)</p>
      </div>

      <form
        onSubmit={startChat}
        className="flex flex-wrap gap-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm"
        data-testid="start-dm-form"
      >
        <input
          name="username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder="Username to message"
          className="min-w-[12rem] flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-[#18453B]"
          data-testid="start-dm-username"
        />
        <button
          type="submit"
          disabled={starting || !username.trim()}
          className="rounded-xl bg-[#18453B] px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
        >
          {starting ? 'Opening…' : 'Message'}
        </button>
      </form>

      {error && (
        <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
          {error}
        </p>
      )}

      {items === null ? (
        <div className="h-40 animate-pulse rounded-2xl bg-slate-200/70" />
      ) : items.length === 0 ? (
        <p
          className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-slate-500"
          data-testid="messages-empty"
        >
          No conversations yet. Start one with a username above.
        </p>
      ) : (
        <ul className="space-y-2" data-testid="conversations-list">
          {items.map((c) => (
            <li key={c.id}>
              <Link
                href={'/messages/' + c.id}
                data-testid="conversation-row"
                className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm transition hover:border-slate-300"
              >
                <Avatar user={c.other_user} size={44} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="truncate font-semibold">
                      {c.other_user.display_name}{' '}
                      <span className="font-normal text-slate-500">@{c.other_user.username}</span>
                    </p>
                    {c.unread_count > 0 && (
                      <span className="shrink-0 rounded-md bg-rose-600 px-1.5 text-[10px] font-bold text-white">
                        {c.unread_count}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-sm text-slate-600">
                    {c.last_body ?? 'No messages yet'}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    conversations.id={c.id}
                    {c.last_created_at ? ' · ' + new Date(c.last_created_at).toLocaleString() : ''}
                  </p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
