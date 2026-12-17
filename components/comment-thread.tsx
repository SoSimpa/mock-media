'use client'

import Link from 'next/link'
import { useState } from 'react'
import { CornerDownRight } from 'lucide-react'
import { Avatar, timeAgo } from './ui'
import { useApp } from './providers'
import { buildThreads, type ThreadNode } from '@/lib/ui-traces'
import type { CommentView } from '@/lib/ui-types'

/** Visual indent stops growing after this depth; deeper replies keep the same indent. */
export const MAX_INDENT_DEPTH = 4

export function CommentThread({
  comments,
  onReply,
}: {
  comments: CommentView[]
  onReply: (parent: CommentView, body: string) => Promise<void>
}) {
  const roots = buildThreads(comments)
  return (
    <div>
      {roots.map((n) => (
        <ThreadItem key={n.comment.id} node={n} onReply={onReply} />
      ))}
    </div>
  )
}

function ThreadItem({ node, onReply }: { node: ThreadNode; onReply: (parent: CommentView, body: string) => Promise<void> }) {
  const { user } = useApp()
  const c = node.comment
  const [replying, setReplying] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const indent = Math.min(node.depth, MAX_INDENT_DEPTH)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!text.trim()) return
    setBusy(true)
    setError(null)
    try {
      await onReply(c, text)
      setText('')
      setReplying(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reply.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={node.depth > 0 ? 'border-t border-slate-100' : 'border-t border-slate-100'}>
      <div
        data-testid="comment"
        data-comment-id={c.id}
        data-parent-id={c.parent_comment_id ?? ''}
        data-depth={node.depth}
        className="flex gap-3 py-3 pr-4"
        style={{ paddingLeft: 16 + indent * 28 }}
      >
        {node.depth > 0 && <CornerDownRight size={15} className="mt-2 shrink-0 text-slate-300" aria-hidden />}
        <Link href={'/profile/' + c.author.username}>
          <Avatar user={c.author} size={node.depth > 0 ? 28 : 32} />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="text-sm">
            <Link href={'/profile/' + c.author.username} className="font-semibold hover:underline">{c.author.display_name}</Link>{' '}
            <span className="text-slate-500">@{c.author.username} · </span>
            <span className="text-slate-500" suppressHydrationWarning>{timeAgo(c.created_at)}</span>
          </div>
          {node.parentAuthor && (
            <div className="text-xs text-slate-500" data-testid="replying-to">
              replying to <Link href={'/profile/' + node.parentAuthor} className="text-[#18453B] hover:underline">@{node.parentAuthor}</Link>
            </div>
          )}
          <p className="whitespace-pre-wrap break-words text-[15px]">{c.body}</p>
          <div className="mt-1 flex items-center gap-3 text-xs text-slate-500">
            {user && (
              <button type="button" data-testid="reply-button" onClick={() => setReplying((v) => !v)} className="font-medium hover:text-[#18453B]">
                {replying ? 'Cancel' : 'Reply'}
              </button>
            )}
            <span className="font-mono text-[10.5px] text-slate-400">
              comments.id={c.id} · parent_comment_id={c.parent_comment_id ?? 'NULL'}
            </span>
          </div>
          {replying && user && (
            <form onSubmit={submit} className="mt-2 flex gap-2" data-testid="reply-form">
              <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                maxLength={280}
                autoFocus
                placeholder={'Reply to @' + c.author.username}
                aria-label={'Reply to @' + c.author.username}
                className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm outline-none focus:border-[#18453B] focus:bg-white"
              />
              <button type="submit" disabled={busy || !text.trim()} className="rounded-xl bg-[#18453B] px-3 text-sm font-semibold text-white disabled:opacity-40">
                Reply
              </button>
            </form>
          )}
          {error && <p role="alert" className="mt-1 text-xs text-rose-600">{error}</p>}
        </div>
      </div>
      {node.children.length > 0 && (
        <div className={indent < MAX_INDENT_DEPTH ? 'ml-0 border-l-0' : ''}>
          {node.children.map((ch) => (
            <ThreadItem key={ch.comment.id} node={ch} onReply={onReply} />
          ))}
        </div>
      )}
    </div>
  )
}
