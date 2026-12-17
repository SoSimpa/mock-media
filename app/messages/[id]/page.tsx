'use client'

import Link from 'next/link'
import { use, useCallback, useEffect, useState } from 'react'
import { getApi } from '@/lib/ui-api'
import { useApp, useHoodContent } from '@/components/providers'
import { Avatar } from '@/components/ui'
import type { ConversationView, MessageView, QueryTrace } from '@/lib/ui-types'

export default function ConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: idRaw } = use(params)
  const conversationId = Number(idRaw)
  const { user, authReady, dataVersion, bumpData, setActionTraces, setHoodOpen } = useApp()
  const [other, setOther] = useState<ConversationView['other_user'] | null>(null)
  const [messages, setMessages] = useState<MessageView[] | null>(null)
  const [traces, setTraces] = useState<QueryTrace[]>([])
  const [body, setBody] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [notFound, setNotFound] = useState(false)

  const load = useCallback(async () => {
    if (!user || !Number.isFinite(conversationId) || conversationId < 1) {
      setNotFound(true)
      return
    }
    try {
      const [conv, msg] = await Promise.all([
        getApi().getConversations(),
        getApi().getMessages(conversationId, { limit: 50 }),
      ])
      const mine = conv.data.find((c) => c.id === conversationId)
      if (!mine) {
        setNotFound(true)
        return
      }
      setOther(mine.other_user)
      setMessages(msg.data)
      setTraces([...conv.trace, ...msg.trace])
      setNotFound(false)
      setError(null)
      if (msg.marked_read > 0) bumpData()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load conversation.')
      setMessages([])
    }
  }, [user, conversationId, bumpData])

  useEffect(() => {
    if (!authReady) return
    const t = setTimeout(() => void load(), 0)
    return () => clearTimeout(t)
  }, [authReady, user?.id, dataVersion, load])

  useHoodContent(
    { page: other ? 'DM @' + other.username : 'Conversation', traces },
    [traces, other?.username],
  )

  async function refresh() {
    await load()
  }

  async function send(e: React.FormEvent) {
    e.preventDefault()
    if (!body.trim() || sending) return
    setSending(true)
    setError(null)
    try {
      const r = await getApi().sendMessage(conversationId, body)
      setBody('')
      setActionTraces(r.trace)
      setHoodOpen(true)
      setMessages((prev) => [...(prev ?? []), r.message])
      bumpData()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send message.')
    } finally {
      setSending(false)
    }
  }

  if (authReady && !user) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <h1 className="text-xl font-bold">Messages</h1>
        <Link href="/login" className="mt-3 inline-block text-sm text-[#18453B] hover:underline">
          Log in
        </Link>
      </div>
    )
  }

  if (notFound) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <h1 className="text-xl font-bold">Conversation not found</h1>
        <Link href="/messages" className="mt-3 inline-block text-sm text-[#18453B] hover:underline">
          Back to messages
        </Link>
      </div>
    )
  }

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <Link href="/messages" className="text-sm text-[#18453B] hover:underline">
            ← Messages
          </Link>
          {other && (
            <h1 className="mt-1 text-xl font-bold" data-testid="dm-header">
              {other.display_name}{' '}
              <Link href={'/profile/' + other.username} className="text-base font-normal text-slate-500 hover:underline">
                @{other.username}
              </Link>
            </h1>
          )}
          <p className="text-xs text-slate-500">Refresh to poll for new messages</p>
        </div>
        <button
          type="button"
          data-testid="dm-refresh"
          onClick={() => void refresh()}
          className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-50"
        >
          Refresh
        </button>
      </div>

      {error && (
        <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
          {error}
        </p>
      )}

      <div
        className="min-h-[16rem] space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
        data-testid="dm-thread"
      >
        {messages === null ? (
          <div className="h-24 animate-pulse rounded-xl bg-slate-100" />
        ) : messages.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">Say hello — this thread is empty.</p>
        ) : (
          messages.map((m) => {
            const mine = user && m.sender_id === user.id
            return (
              <div
                key={m.id}
                data-testid="dm-message"
                data-mine={mine ? '1' : '0'}
                className={'flex gap-2 ' + (mine ? 'justify-end' : 'justify-start')}
              >
                {!mine && <Avatar user={m.sender} size={28} />}
                <div
                  className={
                    'max-w-[80%] rounded-2xl px-3 py-2 text-sm ' +
                    (mine ? 'bg-[#18453B] text-white' : 'bg-slate-100 text-slate-900')
                  }
                >
                  <p className="whitespace-pre-wrap break-words">{m.body}</p>
                  <p className={'mt-1 text-[10px] ' + (mine ? 'text-white/70' : 'text-slate-500')}>
                    {new Date(m.created_at).toLocaleString()}
                    {m.read_at ? ' · read' : ''}
                  </p>
                </div>
              </div>
            )
          })
        )}
      </div>

      <form onSubmit={send} className="flex gap-2" data-testid="dm-compose">
        <input
          name="body"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          maxLength={2000}
          placeholder="Write a message…"
          className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-[#18453B]"
        />
        <button
          type="submit"
          disabled={sending || !body.trim()}
          className="rounded-xl bg-[#18453B] px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
        >
          Send
        </button>
      </form>
    </div>
  )
}
