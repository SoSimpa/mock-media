'use client'

import Link from 'next/link'
import { useState } from 'react'
import { Heart, MessageCircle, Trash2 } from 'lucide-react'
import { Avatar, timeAgo } from './ui'
import { useApp } from './providers'
import { ConfirmDialog } from './confirm-dialog'
import { getApi } from '@/lib/ui-api'
import type { PostView } from '@/lib/ui-types'

export function PostCard({
  post,
  onChange,
  onDeleted,
  linkToDetail = true,
}: {
  post: PostView
  onChange?: (p: PostView) => void
  /** Called after the post was deleted on the server, so the page can update its list. */
  onDeleted?: (postId: number) => void
  linkToDetail?: boolean
}) {
  const { user, setActionTraces, setHoodOpen } = useApp()
  const [busy, setBusy] = useState(false)
  const [liked, setLiked] = useState(post.liked_by_me)
  const [count, setCount] = useState(post.like_count)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const isOwner = !!user && user.id === post.author.id

  async function toggleLike() {
    if (!user || busy) return
    setBusy(true)
    const next = !liked
    setLiked(next)
    setCount((c) => c + (next ? 1 : -1))
    try {
      const result = await getApi().setLike(post.id, next)
      setLiked(result.liked_by_me)
      setCount(result.like_count)
      setActionTraces(result.trace)
      setHoodOpen(true)
      onChange?.({ ...post, liked_by_me: result.liked_by_me, like_count: result.like_count })
    } catch {
      setLiked(!next)
      setCount((c) => c + (next ? -1 : 1))
    } finally {
      setBusy(false)
    }
  }

  async function confirmDelete() {
    if (!user) return
    setDeleting(true)
    setDeleteError(null)
    try {
      const result = await getApi().deletePost(post.id)
      setActionTraces(result.trace)
      setConfirmOpen(false)
      setHoodOpen(true)
      onDeleted?.(post.id)
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Could not delete the post.')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <article data-testid="post-card" data-post-id={post.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:shadow-md">
      <div className="flex gap-3">
        <Link href={'/profile/' + post.author.username}>
          <Avatar user={post.author} />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-1.5 text-sm">
            <Link href={'/profile/' + post.author.username} className="font-semibold hover:underline">
              {post.author.display_name}
            </Link>
            <span className="text-slate-500">@{post.author.username}</span>
            <span className="text-slate-400">·</span>
            <time className="text-slate-500" dateTime={post.created_at} title={post.created_at} suppressHydrationWarning>
              {timeAgo(post.created_at)}
            </time>
            {isOwner && (
              <button
                type="button"
                data-testid="delete-post"
                onClick={() => {
                  setDeleteError(null)
                  setConfirmOpen(true)
                }}
                aria-label={'Delete post ' + post.id}
                title="Delete post"
                className="ml-auto rounded-full p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
              >
                <Trash2 size={16} />
              </button>
            )}
          </div>
          {linkToDetail ? (
            <Link href={'/post/' + post.id} className="mt-1 block whitespace-pre-wrap break-words text-[15px] leading-6">
              {post.body}
            </Link>
          ) : (
            <p className="mt-1 whitespace-pre-wrap break-words text-[17px] leading-7">{post.body}</p>
          )}
          <div className="mt-3 flex items-center gap-5 text-sm text-slate-500">
            <Link href={'/post/' + post.id} className="flex items-center gap-1.5 hover:text-sky-600" aria-label={post.comment_count + ' comments'}>
              <MessageCircle size={17} /> {post.comment_count}
            </Link>
            <button
              type="button"
              data-testid="like-button"
              onClick={toggleLike}
              disabled={!user}
              aria-pressed={liked}
              title={user ? (liked ? 'Unlike' : 'Like') : 'Log in to like'}
              className={'flex items-center gap-1.5 transition disabled:cursor-not-allowed ' + (liked ? 'text-rose-600' : 'hover:text-rose-600')}
            >
              <Heart size={17} className={liked ? 'fill-rose-600' : ''} /> {count}
            </button>
            <span className="ml-auto font-mono text-[11px] text-slate-400">posts.id={post.id}</span>
          </div>
        </div>
      </div>
      <ConfirmDialog
        open={confirmOpen}
        title="Delete this post?"
        confirmLabel="Delete"
        busy={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setConfirmOpen(false)}
      >
        <p className="line-clamp-3 rounded-lg bg-slate-50 px-3 py-2 text-slate-700">{post.body}</p>
        <p className="mt-2">
          This cannot be undone. Its <b>{count}</b> like{count === 1 ? '' : 's'} and <b>{post.comment_count}</b> comment
          {post.comment_count === 1 ? '' : 's'} will be removed too by <code>ON DELETE CASCADE</code>.
        </p>
        {deleteError && <p role="alert" className="mt-2 text-rose-600">{deleteError}</p>}
      </ConfirmDialog>
    </article>
  )
}
