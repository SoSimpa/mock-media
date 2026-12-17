'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { getApi } from '@/lib/ui-api'
import { useApp, useHoodContent } from '@/components/providers'
import { scorePassword } from '@/lib/password-strength-client'
import type { QueryTrace } from '@/lib/ui-types'

export default function AccountSettingsPage() {
  const { user, authReady, refreshUser, bumpData, setHoodOpen } = useApp()
  const router = useRouter()
  const [traces, setTraces] = useState<QueryTrace[]>([])

  const [newUsername, setNewUsername] = useState('')
  const [usernamePassword, setUsernamePassword] = useState('')
  const [usernameMsg, setUsernameMsg] = useState<string | null>(null)
  const [usernameErr, setUsernameErr] = useState<string | null>(null)
  const [usernameBusy, setUsernameBusy] = useState(false)

  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [passwordMsg, setPasswordMsg] = useState<string | null>(null)
  const [passwordErr, setPasswordErr] = useState<string | null>(null)
  const [passwordBusy, setPasswordBusy] = useState(false)

  useHoodContent({ page: 'Settings · Account', traces }, [traces])

  if (!authReady) return <p className="text-sm text-slate-500">Loading…</p>
  if (!user) {
    return (
      <p className="text-sm text-slate-600 dark:text-slate-300">
        <button type="button" className="font-medium text-[#18453B] underline" onClick={() => router.push('/login')}>
          Log in
        </button>{' '}
        to manage your account.
      </p>
    )
  }

  const strength = scorePassword(newPassword)

  async function changeUsername(e: React.FormEvent) {
    e.preventDefault()
    setUsernameBusy(true)
    setUsernameErr(null)
    setUsernameMsg(null)
    try {
      const res = await getApi().changeUsername({ username: newUsername, password: usernamePassword })
      setTraces(res.trace ?? [])
      setHoodOpen(true)
      setUsernameMsg('Username updated to @' + res.user.username)
      setNewUsername('')
      setUsernamePassword('')
      await refreshUser()
      bumpData()
      router.replace('/settings/account')
    } catch (err) {
      setUsernameErr(err instanceof Error ? err.message : 'Could not change username')
    } finally {
      setUsernameBusy(false)
    }
  }

  async function changePassword(e: React.FormEvent) {
    e.preventDefault()
    setPasswordBusy(true)
    setPasswordErr(null)
    setPasswordMsg(null)
    try {
      const res = await getApi().changePassword({
        current_password: currentPassword,
        new_password: newPassword,
      })
      setTraces(res.trace ?? [])
      setHoodOpen(true)
      setPasswordMsg('Password updated. Other sessions were invalidated (token_version=' + res.token_version + ').')
      setCurrentPassword('')
      setNewPassword('')
      await refreshUser()
    } catch (err) {
      setPasswordErr(err instanceof Error ? err.message : 'Could not change password')
    } finally {
      setPasswordBusy(false)
    }
  }

  return (
    <div className="space-y-8">
      <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-slate-900">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-50">Change username</h2>
        <p className="mt-1 text-sm text-slate-500">
          Current: <strong>@{user.username}</strong>. Re-enter your password. Must be unique.
        </p>
        <form onSubmit={changeUsername} className="mt-4 space-y-3" data-testid="change-username-form">
          <label className="block text-sm">
            <span className="mb-1 block font-medium">New username</span>
            <input
              name="username"
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
              autoComplete="username"
              required
              className="w-full rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-600 dark:bg-slate-950"
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Current password</span>
            <input
              name="password"
              type="password"
              value={usernamePassword}
              onChange={(e) => setUsernamePassword(e.target.value)}
              autoComplete="current-password"
              required
              className="w-full rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-600 dark:bg-slate-950"
            />
          </label>
          {usernameErr && <p role="alert" className="text-sm text-rose-600">{usernameErr}</p>}
          {usernameMsg && <p className="text-sm text-emerald-700 dark:text-emerald-400">{usernameMsg}</p>}
          <button
            type="submit"
            disabled={usernameBusy}
            className="rounded-xl bg-[#18453B] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {usernameBusy ? 'Saving…' : 'Update username'}
          </button>
        </form>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-slate-900">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-50">Change password</h2>
        <p className="mt-1 text-sm text-slate-500">
          Requires a strong password. Saves a new bcrypt hash and bumps <code>token_version</code> so other JWTs stop working.
        </p>
        <form onSubmit={changePassword} className="mt-4 space-y-3" data-testid="change-password-form">
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Current password</span>
            <input
              name="current_password"
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              autoComplete="current-password"
              required
              className="w-full rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-600 dark:bg-slate-950"
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium">New password</span>
            <input
              name="new_password"
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              autoComplete="new-password"
              required
              className="w-full rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-600 dark:bg-slate-950"
            />
          </label>
          {newPassword && (
            <p data-testid="password-strength" className="text-xs text-slate-500">
              Strength: <span className="font-medium">{strength.label}</span> (score {strength.score}/4)
              {!strength.ok && ' — need upper, lower, and a digit or symbol'}
            </p>
          )}
          {passwordErr && <p role="alert" className="text-sm text-rose-600">{passwordErr}</p>}
          {passwordMsg && <p className="text-sm text-emerald-700 dark:text-emerald-400">{passwordMsg}</p>}
          <button
            type="submit"
            disabled={passwordBusy || (newPassword.length > 0 && !strength.ok)}
            className="rounded-xl bg-[#18453B] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {passwordBusy ? 'Saving…' : 'Update password'}
          </button>
        </form>
      </section>
    </div>
  )
}
