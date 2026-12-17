'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { use, useCallback, useEffect, useState } from 'react'
import { CalendarDays } from 'lucide-react'
import { getApi } from '@/lib/ui-api'
import { useApp, useHoodContent } from '@/components/providers'
import { PostCard } from '@/components/post-card'
import { Avatar } from '@/components/ui'
import type { PostView, ProfileView, QueryTrace } from '@/lib/ui-types'

export default function ProfilePage({ params }: { params: Promise<{ username: string }> }) {
  const { username } = use(params)
  const router = useRouter()
  const { user, authReady, dataVersion, bumpData, refreshUser, setActionTraces, setHoodOpen } = useApp()
  const [profile, setProfile] = useState<ProfileView | null>(null)
  const [posts, setPosts] = useState<PostView[]>([])
  const [traces, setTraces] = useState<QueryTrace[]>([])
  const [notFound, setNotFound] = useState(false)
  const [editing, setEditing] = useState(false)
  const [displayName, setDisplayName] = useState('')
  const [bio, setBio] = useState('')
  const [avatarUrl, setAvatarUrl] = useState('')
  const [editBusy, setEditBusy] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)
  const [modBusy, setModBusy] = useState(false)
  const [modError, setModError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const api = getApi()
    try {
      const [p, up, users] = await Promise.all([api.getProfile(username), api.getUserPosts(username), api.inspectUsersTable()])
      setProfile(p.data)
      setPosts(up.data)
      setDisplayName(p.data.user.display_name)
      setBio(p.data.user.bio ?? '')
      setAvatarUrl(p.data.user.avatar_url ?? '')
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
    if (!profile || !user || modBusy) return
    setModBusy(true)
    setModError(null)
    try {
      const result = await getApi().setFollow(profile.user.username, !profile.is_following)
      setActionTraces(result.trace)
      setHoodOpen(true)
      bumpData()
    } catch (err) {
      setModError(err instanceof Error ? err.message : 'Could not update follow.')
    } finally {
      setModBusy(false)
    }
  }

  async function toggleBlock() {
    if (!profile || !user || modBusy) return
    setModBusy(true)
    setModError(null)
    try {
      const result = await getApi().setBlock(profile.user.username, !profile.is_blocked_by_me)
      setActionTraces(result.trace)
      setHoodOpen(true)
      bumpData()
    } catch (err) {
      setModError(err instanceof Error ? err.message : 'Could not update block.')
    } finally {
      setModBusy(false)
    }
  }

  async function toggleMute() {
    if (!profile || !user || modBusy) return
    setModBusy(true)
    setModError(null)
    try {
      const result = await getApi().setMute(profile.user.username, !profile.is_muted_by_me)
      setActionTraces(result.trace)
      setHoodOpen(true)
      bumpData()
    } catch (err) {
      setModError(err instanceof Error ? err.message : 'Could not update mute.')
    } finally {
      setModBusy(false)
    }
  }

  async function startDm() {
    if (!profile || !user || modBusy) return
    setModBusy(true)
    setModError(null)
    try {
      const result = await getApi().openConversation(profile.user.username)
      setActionTraces(result.trace)
      setHoodOpen(true)
      router.push('/messages/' + result.conversation.id)
    } catch (err) {
      setModError(err instanceof Error ? err.message : 'Could not open messages.')
      setModBusy(false)
    }
  }

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault()
    if (!profile) return
    setEditBusy(true)
    setEditError(null)
    try {
      const result = await getApi().updateProfile(profile.user.username, {
        display_name: displayName,
        bio: bio.trim() ? bio : null,
        avatar_url: avatarUrl.trim() ? avatarUrl.trim() : null,
      })
      setProfile(result.profile)
      setActionTraces(result.trace)
      setHoodOpen(true)
      setEditing(false)
      await refreshUser()
      bumpData()
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Could not save profile.')
    } finally {
      setEditBusy(false)
    }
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
            <div className="-mt-10 flex flex-wrap items-end justify-between gap-2">
              <div className="rounded-full ring-4 ring-white"><Avatar user={profile.user} size={80} /></div>
              {!profile.is_me && user && (
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {!profile.is_blocked_by_me && !profile.has_blocked_me && (
                    <button
                      type="button"
                      data-testid="message-button"
                      disabled={modBusy}
                      onClick={() => void startDm()}
                      className="rounded-full border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      Message
                    </button>
                  )}
                  {!profile.is_blocked_by_me && !profile.has_blocked_me && (
                    <button
                      type="button"
                      data-testid="follow-button"
                      disabled={modBusy}
                      onClick={() => void toggleFollow()}
                      className={
                        'rounded-full px-4 py-1.5 text-sm font-semibold disabled:opacity-40 ' +
                        (profile.is_following
                          ? 'border border-slate-300 text-slate-700 hover:border-rose-300 hover:text-rose-600'
                          : 'bg-slate-900 text-white hover:bg-slate-700')
                      }
                    >
                      {profile.is_following ? 'Following' : 'Follow'}
                    </button>
                  )}
                </div>
              )}
              {profile.is_me && (
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600">This is you</span>
                  <button
                    type="button"
                    data-testid="edit-profile-button"
                    onClick={() => {
                      setDisplayName(profile.user.display_name)
                      setBio(profile.user.bio ?? '')
                      setAvatarUrl(profile.user.avatar_url ?? '')
                      setEditError(null)
                      setEditing((v) => !v)
                    }}
                    className="rounded-full border border-slate-300 px-4 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    {editing ? 'Cancel' : 'Edit profile'}
                  </button>
                </div>
              )}
            </div>
            {!profile.is_me && user && (
              <div className="mt-3 flex flex-wrap items-center gap-2" data-testid="moderation-controls">
                <button
                  type="button"
                  data-testid="mute-button"
                  disabled={modBusy || profile.is_blocked_by_me}
                  onClick={() => void toggleMute()}
                  className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                >
                  {profile.is_muted_by_me ? 'Unmute' : 'Mute'}
                </button>
                <button
                  type="button"
                  data-testid="block-button"
                  disabled={modBusy}
                  onClick={() => void toggleBlock()}
                  className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-40"
                >
                  {profile.is_blocked_by_me ? 'Unblock' : 'Block'}
                </button>
                {profile.is_blocked_by_me && (
                  <span className="text-xs text-slate-500">You blocked this account</span>
                )}
                {profile.has_blocked_me && !profile.is_blocked_by_me && (
                  <span className="text-xs text-slate-500">This account blocked you</span>
                )}
                {profile.is_muted_by_me && !profile.is_blocked_by_me && (
                  <span className="text-xs text-slate-500">Muted in your feed</span>
                )}
                {modError && (
                  <p role="alert" className="w-full text-xs text-rose-600">
                    {modError}
                  </p>
                )}
              </div>
            )}
            {editing && profile.is_me ? (
              <form onSubmit={saveProfile} className="mt-4 space-y-3" data-testid="edit-profile-form">
                <label className="block text-sm">
                  <span className="font-medium text-slate-700">Display name</span>
                  <input
                    name="display_name"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    maxLength={50}
                    required
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-[#18453B]"
                  />
                </label>
                <label className="block text-sm">
                  <span className="font-medium text-slate-700">Bio</span>
                  <textarea
                    name="bio"
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    maxLength={280}
                    rows={3}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-[#18453B]"
                  />
                </label>
                <label className="block text-sm">
                  <span className="font-medium text-slate-700">Avatar URL</span>
                  <input
                    name="avatar_url"
                    value={avatarUrl}
                    onChange={(e) => setAvatarUrl(e.target.value)}
                    placeholder="https://… or /api/media/…"
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-[#18453B]"
                  />
                  <span className="mt-1 block text-xs text-slate-500">
                    http(s) URL, site-relative path, or upload a local image below.
                  </span>
                </label>
                <label className="block text-sm">
                  <span className="font-medium text-slate-700">Upload avatar</span>
                  <input
                    type="file"
                    name="avatar_file"
                    data-testid="avatar-file-input"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    className="mt-1 block w-full text-sm"
                    onChange={async (e) => {
                      const file = e.target.files?.[0]
                      if (!file || !profile) return
                      setEditBusy(true)
                      setEditError(null)
                      try {
                        const up = await getApi().uploadImage(file, 'avatar')
                        setAvatarUrl(up.url)
                        setActionTraces(up.trace)
                        setHoodOpen(true)
                      } catch (err) {
                        setEditError(err instanceof Error ? err.message : 'Upload failed.')
                      } finally {
                        setEditBusy(false)
                        e.target.value = ''
                      }
                    }}
                  />
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    disabled={editBusy || !displayName.trim()}
                    className="rounded-xl bg-[#18453B] px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
                  >
                    Save
                  </button>
                  {editError && (
                    <p role="alert" className="text-sm text-rose-600">
                      {editError}
                    </p>
                  )}
                </div>
              </form>
            ) : (
              <>
                <h1 className="mt-3 text-xl font-bold">{profile.user.display_name}</h1>
                <div className="text-sm text-slate-500">@{profile.user.username}</div>
                {profile.user.bio && <p className="mt-2 text-[15px]">{profile.user.bio}</p>}
                <div className="mt-2 flex items-center gap-1.5 text-xs text-slate-500">
                  <CalendarDays size={14} /> Joined {new Date(profile.user.created_at).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'America/Detroit' })}
                </div>
              </>
            )}
            <div className="mt-3 flex gap-5 text-sm">
              <span><b>{profile.post_count}</b> <span className="text-slate-500">posts</span></span>
              <Link
                href={'/profile/' + profile.user.username + '/following'}
                className="hover:underline"
                data-testid="following-count-link"
              >
                <b>{profile.following_count}</b> <span className="text-slate-500">following</span>
              </Link>
              <Link
                href={'/profile/' + profile.user.username + '/followers'}
                className="hover:underline"
                data-testid="followers-count-link"
              >
                <b>{profile.follower_count}</b> <span className="text-slate-500">followers</span>
              </Link>
            </div>
          </div>
        </section>
      )}
      {posts.map((p) => (
        <PostCard
          key={p.id + '-' + p.like_count + '-' + (p.edited_at ?? '')}
          post={p}
          surface="profile"
          onChange={(updated) => setPosts((prev) => prev.map((x) => (x.id === updated.id ? updated : x)))}
          onDeleted={(id) => {
            setPosts((prev) => prev.filter((x) => x.id !== id))
            setProfile((prev) => (prev ? { ...prev, post_count: Math.max(0, prev.post_count - 1) } : prev))
          }}
        />
      ))}
      {profile && posts.length === 0 && (
        <p className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-slate-500">
          {profile.is_blocked_by_me || profile.has_blocked_me
            ? 'Posts are hidden while a block exists between these accounts.'
            : 'No posts yet.'}
        </p>
      )}
    </div>
  )
}
