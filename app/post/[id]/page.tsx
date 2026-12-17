'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { use, useCallback, useEffect, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { getApi } from '@/lib/ui-api'
import { useApp, useHoodContent } from '@/components/providers'
import { PostCard } from '@/components/post-card'
import { PostAnalyticsPanel } from '@/components/analytics-panel'
import { CommentThread } from '@/components/comment-thread'
import { Avatar } from '@/components/ui'
import type { CommentView, PostView, QueryTrace } from '@/lib/ui-types'

export default function PostPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const postId = Number(id)
  const router = useRouter()
  const { user, authReady, dataVersion, setActionTraces, setHoodOpen } = useApp()
  const [post, setPost] = useState<PostView | null>(null)
  const [comments, setComments] = useState<CommentView[]>([])
  const [traces, setTraces] = useState<QueryTrace[]>([])
  const [body, setBody] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  const [deleted, setDeleted] = useState(false)
  const [localVersion, setLocalVersion] = useState(0)

  const load = useCallback(async () => {
    const api = getApi()
    try {
      const [p, c] = await Promise.all([api.getPost(postId), api.getComments(postId)])
      setPost(p.data)
      setComments(c.data)
      setTraces([...p.trace, ...c.trace])
    } catch {
      setMissing(true)
    }
  }, [postId])

  useEffect(() => {
    if (!authReady || deleted) return
    const t = setTimeout(() => void load(), 0)
    return () => clearTimeout(t)
  }, [authReady, user?.id, dataVersion, localVersion, load, deleted])

  useHoodContent({ page: 'Post #' + id, traces }, [traces, id])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    try {
      const { comment: created, trace } = await getApi().addComment(postId, body, null)
      setBody('')
      setComments((prev) => [...prev, created])
      setActionTraces(trace)
      setHoodOpen(true)
      setLocalVersion((v) => v + 1)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not comment.')
    }
  }

  async function reply(parent: CommentView, text: string) {
    const { comment: created, trace } = await getApi().addComment(postId, text, parent.id)
    setComments((prev) => [...prev, created])
    setActionTraces(trace)
    setHoodOpen(true)
    setLocalVersion((v) => v + 1)
  }

  if (deleted) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm" data-testid="post-deleted">
        <h1 className="text-lg font-semibold">Post deleted</h1>
        <p className="mt-1 text-sm text-slate-500">Its likes and comments were removed with it (ON DELETE CASCADE). See Under the Hood.</p>
        <Link href="/feed" className="mt-3 inline-block text-sm text-[#18453B] hover:underline">Back to feed</Link>
      </div>
    )
  }
  if (missing) return <p className="text-center text-slate-500">Post not found.</p>

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Link href="/feed" className="inline-flex items-center gap-1 text-sm text-slate-600 hover:text-slate-900"><ArrowLeft size={15} /> Back</Link>
      {post && (
        <PostCard
          key={post.like_count + '-' + String(post.liked_by_me)}
          post={post}
          linkToDetail={false}
          surface="post"
          onDeleted={() => {
            setDeleted(true)
            router.prefetch('/feed')
          }}
        />
      )}
      {post && user && user.id === post.author.id && <PostAnalyticsPanel postId={post.id} />}
      {user ? (
        <form onSubmit={submit} className="flex gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" data-testid="comment-form">
          <Avatar user={user} size={36} />
          <div className="flex flex-1 gap-2">
            <input value={body} onChange={(e) => setBody(e.target.value)} maxLength={280} placeholder="Write a comment" aria-label="Comment"
              className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-[#18453B] focus:bg-white" />
            <button type="submit" disabled={!body.trim()} className="rounded-xl bg-[#18453B] px-4 text-sm font-semibold text-white disabled:opacity-40">Comment</button>
          </div>
        </form>
      ) : (
        authReady && <p className="text-sm text-slate-500"><Link href="/login" className="text-[#18453B] hover:underline">Log in</Link> to comment.</p>
      )}
      {error && <p className="text-sm text-rose-600">{error}</p>}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm" data-testid="comment-list">
        <h2 className="border-b border-slate-100 px-4 py-3 text-sm font-semibold">{comments.length} comment{comments.length === 1 ? '' : 's'}</h2>
        <CommentThread
          comments={comments}
          onReply={reply}
          onUpdated={(updated) => setComments((prev) => prev.map((c) => (c.id === updated.id ? updated : c)))}
          onDeleted={() => setLocalVersion((v) => v + 1)}
        />
      </section>
    </div>
  )
}
