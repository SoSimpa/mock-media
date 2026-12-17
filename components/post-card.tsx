'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Bookmark, Eye, Flag, Heart, MessageCircle, Pencil, Quote, Repeat2, Trash2 } from 'lucide-react'
import { Avatar, timeAgo } from './ui'
import { RichText } from './rich-text'
import { useApp } from './providers'
import { ConfirmDialog } from './confirm-dialog'
import { ViewTracker, type ViewSurface } from './view-tracker'
import { PostMediaList } from './post-media'
import { getApi } from '@/lib/ui-api'
import type { PostView } from '@/lib/ui-types'

function LegacyPostMedia({ url, mime }: { url: string; mime: string | null }) {
  if (mime?.startsWith('video/')) {
    return (
      <video
        data-testid="post-video"
        data-mime={mime}
        controls
        playsInline
        preload="metadata"
        className="mt-2 max-h-96 w-full rounded-xl border border-slate-200 bg-black object-contain"
        src={url}
      />
    )
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- local /api/media URLs; user uploads
    <img
      src={url}
      alt=""
      data-testid="post-media"
      data-mime={mime ?? undefined}
      className="mt-2 max-h-80 w-full rounded-xl border border-slate-200 object-cover"
    />
  )
}

function PostAttachments({ post }: { post: PostView }) {
  if (post.media && post.media.length > 0) {
    return <PostMediaList media={post.media} />
  }
  if (post.media_url) {
    return <LegacyPostMedia url={post.media_url} mime={post.media_mime} />
  }
  return null
}

function QuotedBlock({ post }: { post: PostView }) {
  return (
    <Link
      href={'/post/' + post.id}
      data-testid="quoted-post"
      className="mt-2 block rounded-xl border border-slate-200 bg-slate-50/80 p-3 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/80 dark:hover:bg-slate-800"
    >
      <div className="flex flex-wrap items-baseline gap-x-1.5 text-xs text-slate-600 dark:text-slate-300">
        <span className="font-semibold text-slate-800 dark:text-slate-100">{post.author.display_name}</span>
        <span>@{post.author.username}</span>
      </div>
      <p className="mt-1 line-clamp-4 whitespace-pre-wrap break-words text-sm text-slate-800 dark:text-slate-100">
        <RichText text={post.body} />
      </p>
      <PostAttachments post={post} />
    </Link>
  )
}

function RankWhy({ post }: { post: PostView }) {
  const why = post.rank_explanation
  const [open, setOpen] = useState(false)
  if (!why) return null
  return (
    <div className="mt-2" data-testid="rank-why">
      <button
        type="button"
        data-testid="rank-why-toggle"
        onClick={() => setOpen((v) => !v)}
        className="text-xs font-medium text-[#18453B] hover:underline dark:text-emerald-400"
      >
        {open ? 'Hide ranking breakdown' : 'Why am I seeing this?'}
      </button>
      {open && (
        <div
          data-testid="rank-why-panel"
          className="mt-1.5 rounded-xl border border-slate-200 bg-slate-50/90 px-3 py-2 text-xs leading-5 text-slate-700 dark:border-slate-700 dark:bg-slate-800/90 dark:text-slate-200"
        >
          <div className="font-semibold text-slate-900 dark:text-slate-50">Score {why.score.toFixed(2)}</div>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {why.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
          <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-0.5 font-mono text-[11px] text-slate-600">
            <dt>engagement</dt>
            <dd>{why.engagement.toFixed(2)}</dd>
            <dt>following</dt>
            <dd>{why.following.toFixed(2)}</dd>
            <dt>affinity</dt>
            <dd>{why.affinity.toFixed(2)}</dd>
            <dt>freshness</dt>
            <dd>{why.freshness.toFixed(2)}</dd>
            {why.seen_penalty !== 0 && (
              <>
                <dt>seen</dt>
                <dd>{why.seen_penalty.toFixed(2)}</dd>
              </>
            )}
            {why.exploration !== 0 && (
              <>
                <dt>exploration</dt>
                <dd>{why.exploration.toFixed(2)}</dd>
              </>
            )}
          </dl>
        </div>
      )}
    </div>
  )
}

export function PostCard({
  post,
  onChange,
  onDeleted,
  linkToDetail = true,
  onQuote,
  surface = 'feed',
  showRankWhy = false,
}: {
  post: PostView
  onChange?: (p: PostView) => void
  /** Called after the post was deleted on the server, so the page can update its list. */
  onDeleted?: (postId: number) => void
  linkToDetail?: boolean
  /** Opens compose-as-quote when provided (e.g. feed). */
  onQuote?: (p: PostView) => void
  /** Analytics surface for IntersectionObserver view tracking. */
  surface?: ViewSurface
  /** Show “Why am I seeing this?” when For You includes rank_explanation. */
  showRankWhy?: boolean
}) {
  const { user, setActionTraces, setHoodOpen } = useApp()
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [liked, setLiked] = useState(post.liked_by_me)
  const [count, setCount] = useState(post.like_count)
  const [reposted, setReposted] = useState(post.reposted_by_me)
  const [repostCount, setRepostCount] = useState(post.repost_count)
  const [bookmarked, setBookmarked] = useState(post.bookmarked_by_me)
  const [current, setCurrent] = useState(post)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [editText, setEditText] = useState(post.body)
  const [editBusy, setEditBusy] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)
  const [reportOpen, setReportOpen] = useState(false)
  const [reportReason, setReportReason] = useState('')
  const [reportBusy, setReportBusy] = useState(false)
  const [reportError, setReportError] = useState<string | null>(null)
  const [reportDone, setReportDone] = useState(false)
  const isOwner = !!user && user.id === current.author.id

  async function toggleLike() {
    if (!user || busy) return
    setBusy(true)
    const next = !liked
    setLiked(next)
    setCount((c) => c + (next ? 1 : -1))
    try {
      const result = await getApi().setLike(current.id, next)
      setLiked(result.liked_by_me)
      setCount(result.like_count)
      setActionTraces(result.trace)
      setHoodOpen(true)
      const updated = { ...current, liked_by_me: result.liked_by_me, like_count: result.like_count }
      setCurrent(updated)
      onChange?.(updated)
    } catch {
      setLiked(!next)
      setCount((c) => c + (next ? -1 : 1))
    } finally {
      setBusy(false)
    }
  }

  async function toggleRepost() {
    if (!user || busy) return
    setBusy(true)
    const next = !reposted
    setReposted(next)
    setRepostCount((c) => c + (next ? 1 : -1))
    try {
      const result = await getApi().setRepost(current.id, next)
      setReposted(result.reposted_by_me)
      setRepostCount(result.repost_count)
      setActionTraces(result.trace)
      setHoodOpen(true)
      const updated = {
        ...current,
        reposted_by_me: result.reposted_by_me,
        repost_count: result.repost_count,
      }
      setCurrent(updated)
      onChange?.(updated)
    } catch {
      setReposted(!next)
      setRepostCount((c) => c + (next ? -1 : 1))
    } finally {
      setBusy(false)
    }
  }

  async function toggleBookmark() {
    if (!user || busy) return
    setBusy(true)
    const next = !bookmarked
    setBookmarked(next)
    try {
      const result = await getApi().setBookmark(current.id, next)
      setBookmarked(result.bookmarked_by_me)
      setActionTraces(result.trace)
      setHoodOpen(true)
      const updated = { ...current, bookmarked_by_me: result.bookmarked_by_me }
      setCurrent(updated)
      onChange?.(updated)
    } catch {
      setBookmarked(!next)
    } finally {
      setBusy(false)
    }
  }

  async function confirmDelete() {
    if (!user) return
    setDeleting(true)
    setDeleteError(null)
    try {
      const result = await getApi().deletePost(current.id)
      setActionTraces(result.trace)
      setConfirmOpen(false)
      setHoodOpen(true)
      onDeleted?.(current.id)
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Could not delete the post.')
    } finally {
      setDeleting(false)
    }
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault()
    if (!editText.trim()) return
    setEditBusy(true)
    setEditError(null)
    try {
      const result = await getApi().updatePost(current.id, editText)
      setCurrent(result.post)
      onChange?.(result.post)
      setActionTraces(result.trace)
      setHoodOpen(true)
      setEditing(false)
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Could not save edits.')
    } finally {
      setEditBusy(false)
    }
  }

  async function submitReport(e: React.FormEvent) {
    e.preventDefault()
    if (!reportReason.trim() || reportBusy) return
    setReportBusy(true)
    setReportError(null)
    try {
      const result = await getApi().reportPost(current.id, reportReason)
      setActionTraces(result.trace)
      setHoodOpen(true)
      setReportDone(true)
      setReportReason('')
    } catch (err) {
      setReportError(err instanceof Error ? err.message : 'Could not submit report.')
    } finally {
      setReportBusy(false)
    }
  }

  const bodyClass = linkToDetail
    ? 'mt-1 block whitespace-pre-wrap break-words text-[15px] leading-6'
    : 'mt-1 whitespace-pre-wrap break-words text-[17px] leading-7'

  return (
    <article data-testid="post-card" data-post-id={current.id} className="relative rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-sm transition hover:shadow-md dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
      <ViewTracker postId={current.id} surface={surface} />
      <div className="flex gap-3">
        <Link href={'/profile/' + current.author.username}>
          <Avatar user={current.author} />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-1.5 text-sm">
            <Link href={'/profile/' + current.author.username} className="font-semibold hover:underline">
              {current.author.display_name}
            </Link>
            <span className="text-slate-500">@{current.author.username}</span>
            <span className="text-slate-400">·</span>
            <time className="text-slate-500" dateTime={current.created_at} title={current.created_at} suppressHydrationWarning>
              {timeAgo(current.created_at)}
            </time>
            {current.edited_at && (
              <span className="text-xs text-slate-400" data-testid="edited-label" title={current.edited_at}>
                · edited
              </span>
            )}
            {isOwner && (
              <div className="ml-auto flex items-center gap-0.5">
                <button
                  type="button"
                  data-testid="edit-post"
                  onClick={() => {
                    setEditText(current.body)
                    setEditError(null)
                    setEditing((v) => !v)
                  }}
                  aria-label={'Edit post ' + current.id}
                  title="Edit post"
                  className="rounded-full p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                >
                  <Pencil size={15} />
                </button>
                <button
                  type="button"
                  data-testid="delete-post"
                  onClick={() => {
                    setDeleteError(null)
                    setConfirmOpen(true)
                  }}
                  aria-label={'Delete post ' + current.id}
                  title="Delete post"
                  className="rounded-full p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 size={16} />
                </button>
              </div>
            )}
          </div>
          {editing ? (
            <form onSubmit={saveEdit} className="mt-2 space-y-2" data-testid="edit-post-form">
              <textarea
                value={editText}
                onChange={(e) => setEditText(e.target.value)}
                maxLength={280}
                rows={3}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-[#18453B] focus:bg-white"
                aria-label="Edit post body"
              />
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={editBusy || !editText.trim()}
                  className="rounded-xl bg-[#18453B] px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-40"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="rounded-xl px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100"
                >
                  Cancel
                </button>
                {editError && (
                  <p role="alert" className="text-xs text-rose-600">
                    {editError}
                  </p>
                )}
              </div>
            </form>
          ) : linkToDetail ? (
            <Link href={'/post/' + current.id} className={bodyClass}>
              <RichText text={current.body} />
            </Link>
          ) : (
            <p className={bodyClass}>
              <RichText text={current.body} />
            </p>
          )}
          {!editing && <PostAttachments post={current} />}
          {!editing && current.quoted_post && <QuotedBlock post={current.quoted_post} />}
          {showRankWhy && !editing && <RankWhy post={current} />}
          <div className="mt-3 flex flex-wrap items-center gap-4 text-sm text-slate-500">
            <Link href={'/post/' + current.id} className="flex items-center gap-1.5 hover:text-sky-600" aria-label={current.comment_count + ' comments'}>
              <MessageCircle size={17} /> {current.comment_count}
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
            <button
              type="button"
              data-testid="repost-button"
              onClick={toggleRepost}
              disabled={!user}
              aria-pressed={reposted}
              title={user ? (reposted ? 'Undo repost' : 'Repost') : 'Log in to repost'}
              className={
                'flex items-center gap-1.5 transition disabled:cursor-not-allowed ' +
                (reposted ? 'text-emerald-700' : 'hover:text-emerald-700')
              }
            >
              <Repeat2 size={17} /> {repostCount}
            </button>
            {user && (
              <button
                type="button"
                data-testid="quote-button"
                onClick={() => {
                  if (onQuote) onQuote(current)
                  else router.push('/compose?quote=' + current.id)
                }}
                title="Quote post"
                className="flex items-center gap-1.5 hover:text-sky-700"
              >
                <Quote size={16} />
              </button>
            )}
            <button
              type="button"
              data-testid="bookmark-button"
              onClick={toggleBookmark}
              disabled={!user}
              aria-pressed={bookmarked}
              title={user ? (bookmarked ? 'Remove bookmark' : 'Bookmark') : 'Log in to bookmark'}
              className={
                'flex items-center gap-1.5 transition disabled:cursor-not-allowed ' +
                (bookmarked ? 'text-amber-600' : 'hover:text-amber-600')
              }
            >
              <Bookmark size={17} className={bookmarked ? 'fill-amber-600' : ''} />
            </button>
            {user && !isOwner && (
              <button
                type="button"
                data-testid="report-button"
                onClick={() => {
                  setReportOpen((v) => !v)
                  setReportError(null)
                  setReportDone(false)
                }}
                title="Report post"
                className="flex items-center gap-1.5 hover:text-rose-700"
              >
                <Flag size={16} />
              </button>
            )}
            <span
              className="flex items-center gap-1.5"
              data-testid="view-count"
              title="Lifetime views after ETL (post_stats_lifetime)"
              aria-label={(current.view_count ?? 0) + ' views'}
            >
              <Eye size={16} /> {current.view_count ?? 0}
            </span>
            <span className="ml-auto font-mono text-[11px] text-slate-400">posts.id={current.id}</span>
          </div>
          {reportOpen && user && !isOwner && (
            <form
              onSubmit={submitReport}
              className="mt-3 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3"
              data-testid="report-form"
            >
              {reportDone ? (
                <p className="text-sm text-slate-700" data-testid="report-thanks">
                  Report filed. This demo stores it in <code>reports</code> — no auto-takedown.
                </p>
              ) : (
                <>
                  <label className="block text-sm">
                    <span className="font-medium text-slate-700">Why are you reporting this post?</span>
                    <textarea
                      name="reason"
                      value={reportReason}
                      onChange={(e) => setReportReason(e.target.value)}
                      maxLength={500}
                      rows={2}
                      required
                      className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm outline-none focus:border-[#18453B]"
                    />
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={reportBusy || !reportReason.trim()}
                      className="rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
                    >
                      Submit report
                    </button>
                    <button
                      type="button"
                      onClick={() => setReportOpen(false)}
                      className="rounded-lg px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100"
                    >
                      Cancel
                    </button>
                    {reportError && (
                      <p role="alert" className="text-xs text-rose-600">
                        {reportError}
                      </p>
                    )}
                  </div>
                </>
              )}
            </form>
          )}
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
        <p className="line-clamp-3 rounded-lg bg-slate-50 px-3 py-2 text-slate-700">{current.body}</p>
        <p className="mt-2">
          This cannot be undone. Its <b>{count}</b> like{count === 1 ? '' : 's'} and <b>{current.comment_count}</b> comment
          {current.comment_count === 1 ? '' : 's'} will be removed too by <code>ON DELETE CASCADE</code>.
        </p>
        {deleteError && <p role="alert" className="mt-2 text-rose-600">{deleteError}</p>}
      </ConfirmDialog>
    </article>
  )
}
