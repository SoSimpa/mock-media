'use client'

import Link from 'next/link'
import { use, useCallback, useEffect, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { getApi } from '@/lib/ui-api'
import { useApp, useHoodContent } from '@/components/providers'
import { PostCard } from '@/components/post-card'
import { Avatar, timeAgo } from '@/components/ui'
import type { CommentView, PostView, QueryTrace } from '@/lib/ui-types'

export default function PostPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const postId = Number(id)
  const { user, authReady, dataVersion } = useApp()
  const [post, setPost] = useState<PostView | null>(null)
  const [comments, setComments] = useState<CommentView[]>([])
  const [traces, setTraces] = useState<QueryTrace[]>([])
  const [body, setBody] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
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
    if (!authReady) return
    const t = setTimeout(() => void load(), 0)
    return () => clearTimeout(t)
  }, [authReady, user?.id, dataVersion, localVersion, load])

  useHoodContent({ page: 'Post #' + id, traces }, [traces, id])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    try {
      await getApi().addComment(postId, body)
      setBody('')
      setLocalVersion((v) => v + 1)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not comment.')
    }
  }

  if (missing) return <p className="text-center text-slate-500">Post not found.</p>

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Link href="/feed" className="inline-flex items-center gap-1 text-sm text-slate-600 hover:text-slate-900"><ArrowLeft size={15} /> Back</Link>
      {post && <PostCard key={post.like_count + '-' + String(post.liked_by_me)} post={post} linkToDetail={false} />}
      {user ? (
        <form onSubmit={submit} className="flex gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" data-testid="comment-form">
          <Avatar user={user} size={36} />
          <div className="flex flex-1 gap-2">
            <input value={body} onChange={(e) => setBody(e.target.value)} maxLength={280} placeholder="Write a comment" aria-label="Comment"
              className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-[#18453B] focus:bg-white" />
            <button type="submit" disabled={!body.trim()} className="rounded-xl bg-[#18453B] px-4 text-sm font-semibold text-white disabled:opacity-40">Reply</button>
          </div>
        </form>
      ) : (
        authReady && <p className="text-sm text-slate-500"><Link href="/login" className="text-[#18453B] hover:underline">Log in</Link> to comment.</p>
      )}
      {error && <p className="text-sm text-rose-600">{error}</p>}
      <section className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white shadow-sm">
        <h2 className="px-4 py-3 text-sm font-semibold">{comments.length} comment{comments.length === 1 ? '' : 's'}</h2>
        {comments.map((c) => (
          <div key={c.id} className="flex gap-3 px-4 py-3" data-testid="comment">
            <Link href={'/profile/' + c.author.username}><Avatar user={c.author} size={32} /></Link>
            <div className="min-w-0">
              <div className="text-sm">
                <Link href={'/profile/' + c.author.username} className="font-semibold hover:underline">{c.author.display_name}</Link>{' '}
                <span className="text-slate-500">@{c.author.username} · </span>
                <span className="text-slate-500" suppressHydrationWarning>{timeAgo(c.created_at)}</span>
              </div>
              <p className="text-[15px]">{c.body}</p>
            </div>
          </div>
        ))}
      </section>
    </div>
  )
}
