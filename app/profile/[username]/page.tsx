'use client'

import Link from 'next/link'
import { use, useCallback, useEffect, useState } from 'react'
import { CalendarDays } from 'lucide-react'
import { getApi } from '@/lib/ui-api'
import { useApp, useHoodContent } from '@/components/providers'
import { PostCard } from '@/components/post-card'
import { Avatar } from '@/components/ui'
import type { PostView, ProfileView, QueryTrace } from '@/lib/ui-types'

export default function ProfilePage({ params }: { params: Promise<{ username: string }> }) {
  const { username } = use(params)
  const { user, authReady, dataVersion, bumpData, setActionTraces, setHoodOpen } = useApp()
  const [profile, setProfile] = useState<ProfileView | null>(null)
  const [posts, setPosts] = useState<PostView[]>([])
  const [traces, setTraces] = useState<QueryTrace[]>([])
  const [notFound, setNotFound] = useState(false)

  const load = useCallback(async () => {
    const api = getApi()
    try {
      const [p, up, users] = await Promise.all([api.getProfile(username), api.getUserPosts(username), api.inspectUsersTable()])
      setProfile(p.data)
      setPosts(up.data)
      const row = users?.rows.find((r) => r.username === username.toLowerCase())
      setTraces([
        ...p.trace,
        ...up.trace,
        ...(row && users ? [{ ...users, label: 'Storage view: this user row in the users table', rows: [row] }] : []),
      ])
    } catch {
      setNotFound(true)
    }
  }, [username])

  useEffect(() => {
    if (!authReady) return
    const t = setTimeout(() => void load(), 0)
    return () => clearTimeout(t)
  }, [authReady, user?.id, dataVersion, load])

  useHoodContent({ page: 'Profile @' + username, traces }, [traces, username])

  async function toggleFollow() {
    if (!profile || !user) return
    const result = await getApi().setFollow(profile.user.username, !profile.is_following)
    setActionTraces(result.trace)
    setHoodOpen(true)
    bumpData()
  }

  if (notFound) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <h1 className="text-xl font-bold">@{username} not found</h1>
        <Link href="/feed" className="mt-3 inline-block text-sm text-[#18453B] hover:underline">Back to feed</Link>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      {!profile ? (
        <div className="h-48 animate-pulse rounded-2xl bg-slate-200/70" />
      ) : (
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm" data-testid="profile-header">
          <div className="h-24 bg-gradient-to-r from-[#18453B] to-emerald-600" />
          <div className="px-5 pb-5">
            <div className="-mt-10 flex items-end justify-between">
              <div className="rounded-full ring-4 ring-white"><Avatar user={profile.user} size={80} /></div>
              {!profile.is_me && user && (
                <button
                  type="button"
                  data-testid="follow-button"
                  onClick={toggleFollow}
                  className={'rounded-full px-4 py-1.5 text-sm font-semibold ' + (profile.is_following ? 'border border-slate-300 text-slate-700 hover:border-rose-300 hover:text-rose-600' : 'bg-slate-900 text-white hover:bg-slate-700')}
                >
                  {profile.is_following ? 'Following' : 'Follow'}
                </button>
              )}
              {profile.is_me && <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600">This is you</span>}
            </div>
            <h1 className="mt-3 text-xl font-bold">{profile.user.display_name}</h1>
            <div className="text-sm text-slate-500">@{profile.user.username}</div>
            {profile.user.bio && <p className="mt-2 text-[15px]">{profile.user.bio}</p>}
            <div className="mt-2 flex items-center gap-1.5 text-xs text-slate-500">
              <CalendarDays size={14} /> Joined {new Date(profile.user.created_at).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'America/Detroit' })}
            </div>
            <div className="mt-3 flex gap-5 text-sm">
              <span><b>{profile.post_count}</b> <span className="text-slate-500">posts</span></span>
              <span><b>{profile.following_count}</b> <span className="text-slate-500">following</span></span>
              <span><b>{profile.follower_count}</b> <span className="text-slate-500">followers</span></span>
            </div>
          </div>
        </section>
      )}
      {posts.map((p) => <PostCard key={p.id + '-' + p.like_count} post={p} onDeleted={(id) => { setPosts((prev) => prev.filter((x) => x.id !== id)); setProfile((prev) => (prev ? { ...prev, post_count: Math.max(0, prev.post_count - 1) } : prev)) }} />)}
      {profile && posts.length === 0 && <p className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-slate-500">No posts yet.</p>}
    </div>
  )
}
