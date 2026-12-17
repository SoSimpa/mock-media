'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useCallback, useEffect, useState } from 'react'
import {
  BarChart3,
  Bell,
  BookOpen,
  Bookmark,
  Database,
  Home,
  Keyboard,
  LogIn,
  LogOut,
  Mail,
  Moon,
  PenSquare,
  Search,
  Settings,
  Sun,
  Table2,
  UserPlus,
  User as UserIcon,
} from 'lucide-react'
import { useApp } from './providers'
import { UnderTheHood } from './under-the-hood'
import { Avatar } from './ui'
import { getApi } from '@/lib/ui-api'
import { useTheme } from './theme-provider'
import { KeyboardShortcuts } from './keyboard-shortcuts'

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, authReady, hoodOpen, setHoodOpen, refreshUser, bumpData, jwt, dataVersion } = useApp()
  const { theme, toggleTheme, ready: themeReady } = useTheme()
  const pathname = usePathname()
  const router = useRouter()
  const sessionExpired = authReady && jwt?.token_state === 'expired'
  const [unread, setUnread] = useState(0)

  const refreshUnread = useCallback(async () => {
    if (!user) {
      setUnread(0)
      return
    }
    try {
      const r = await getApi().unreadNotificationCount()
      setUnread(r.unread_count)
    } catch {
      setUnread(0)
    }
  }, [user])

  // Refresh badge on navigation and data bumps (no realtime).
  useEffect(() => {
    if (!authReady) return
    const t = setTimeout(() => void refreshUnread(), 0)
    return () => clearTimeout(t)
  }, [authReady, user?.id, pathname, dataVersion, refreshUnread])

  const nav = [
    { href: '/feed', label: 'Feed', icon: Home },
    { href: '/search', label: 'Search', icon: Search },
    ...(authReady && user
      ? [{ href: '/notifications', label: 'Alerts', icon: Bell, badge: unread }]
      : []),
    ...(authReady && user ? [{ href: '/messages', label: 'DMs', icon: Mail }] : []),
    { href: '/compose', label: 'Compose', icon: PenSquare },
    ...(authReady && user ? [{ href: '/bookmarks', label: 'Saved', icon: Bookmark }] : []),
    ...(authReady && user ? [{ href: '/analytics', label: 'Analytics', icon: BarChart3 }] : []),
    ...(authReady && user ? [{ href: '/insights', label: 'Insights', icon: Database }] : []),
    { href: '/learn', label: 'Learn', icon: BookOpen },
    { href: '/schema', label: 'Schema', icon: Table2 },
    ...(authReady && user ? [{ href: '/profile/' + user.username, label: 'Profile', icon: UserIcon }] : []),
    { href: '/settings/appearance', label: 'Settings', icon: Settings },
  ]
  const active = (href: string) => pathname === href || (href !== '/feed' && pathname.startsWith(href))

  async function logout() {
    await getApi().logout()
    await refreshUser()
    bumpData()
    router.push('/login')
  }

  function showShortcutsHelp() {
    window.dispatchEvent(new Event('mm:shortcuts-help'))
  }

  return (
    <div className={'min-h-screen bg-transparent text-slate-900 transition-[padding] duration-300 dark:text-slate-100 ' + (hoodOpen ? 'lg:pr-[480px]' : '')}>
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/85 backdrop-blur dark:border-slate-800 dark:bg-slate-950/85">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4">
          <Link href="/feed" className="flex items-center gap-2 font-bold tracking-tight focus-visible:rounded-lg">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-[#18453B] text-sm text-white">M</span>
            <span>
              Mock<span className="text-[#18453B] dark:text-emerald-400">Media</span>
            </span>
            <span className="hidden rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500 sm:inline dark:bg-slate-800 dark:text-slate-400">mock · data engineering demo</span>
          </Link>
          <nav className="hidden items-center gap-1 lg:flex">
            {nav.map((n) => (
              <Link
                key={n.href}
                href={n.href}
                className={
                  'relative flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#18453B] ' +
                  (active(n.href)
                    ? 'bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-white'
                    : 'text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-900')
                }
              >
                <n.icon size={16} /> {n.label}
                {'badge' in n && typeof n.badge === 'number' && n.badge > 0 && (
                  <span
                    data-testid="nav-unread-badge"
                    className="ml-0.5 grid min-w-[1.15rem] place-items-center rounded-md bg-rose-600 px-1 text-[10px] font-bold text-white"
                  >
                    {n.badge > 99 ? '99+' : n.badge}
                  </span>
                )}
              </Link>
            ))}
          </nav>
          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              data-testid="shortcuts-toggle"
              onClick={showShortcutsHelp}
              aria-label="Keyboard shortcuts"
              title="Keyboard shortcuts (?)"
              className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-900"
            >
              <Keyboard size={16} />
            </button>
            <button
              type="button"
              data-testid="theme-toggle"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              title="Toggle dark mode (D)"
              className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-900"
            >
              {themeReady && theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            <button
              type="button"
              data-testid="hood-header-toggle"
              onClick={() => setHoodOpen(!hoodOpen)}
              aria-pressed={hoodOpen}
              className={
                'flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#18453B] ' +
                (hoodOpen
                  ? 'border-slate-900 bg-slate-900 text-white dark:border-emerald-500 dark:bg-emerald-700'
                  : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-900')
              }
            >
              <Database size={15} /> <span className="hidden sm:inline">Under the Hood</span>
            </button>
            {authReady &&
              (user ? (
                <div className="flex items-center gap-2">
                  <Link href={'/profile/' + user.username} aria-label="Your profile" className="rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#18453B]">
                    <Avatar user={user} size={32} />
                  </Link>
                  <button type="button" onClick={logout} data-testid="logout" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Log out" title="Log out">
                    <LogOut size={17} />
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-1.5">
                  <Link href="/login" className="flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-900">
                    <LogIn size={15} /> Log in
                  </Link>
                  <Link href="/signup" className="hidden items-center gap-1 rounded-lg bg-[#18453B] px-2.5 py-1.5 text-sm font-medium text-white hover:bg-[#12352d] sm:flex">
                    <UserPlus size={15} /> Sign up
                  </Link>
                </div>
              ))}
          </div>
        </div>
      </header>

      {sessionExpired && (
        <div
          role="alert"
          data-testid="session-expired-banner"
          className="border-b border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900"
        >
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2">
            <span>Your session has expired. Please log in again to keep posting, liking, and following.</span>
            <Link href="/login" className="rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800">
              Log in again
            </Link>
          </div>
        </div>
      )}

      <main className="mx-auto max-w-6xl px-4 pb-24 pt-6 md:pb-10">{children}</main>

      <nav data-testid="mobile-nav" className="fixed inset-x-0 bottom-0 z-30 flex border-t border-slate-200 bg-white md:hidden dark:border-slate-800 dark:bg-slate-950">
        {nav.map((n) => (
          <Link
            key={n.href}
            href={n.href}
            data-testid={'mobile-nav-' + n.label.toLowerCase()}
            className={
              'relative flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] font-medium ' +
              (active(n.href) ? 'text-[#18453B] dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400')
            }
          >
            <span className="relative">
              <n.icon size={19} />
              {'badge' in n && typeof n.badge === 'number' && n.badge > 0 && (
                <span
                  data-testid="nav-unread-badge"
                  className="absolute -right-2 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-rose-600 px-0.5 text-[9px] font-bold text-white"
                >
                  {n.badge > 9 ? '9+' : n.badge}
                </span>
              )}
            </span>
            {n.label}
          </Link>
        ))}
      </nav>

      <UnderTheHood />
      <KeyboardShortcuts />
    </div>
  )
}
