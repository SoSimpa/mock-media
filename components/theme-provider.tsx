'use client'

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import {
  APPEARANCE_BOOT_SCRIPT,
  APPEARANCE_COOKIE,
  DEFAULT_APPEARANCE,
  parseAppearanceCookie,
  serializeAppearanceCookie,
  type AppearancePrefs,
} from '@/lib/appearance'
import type { AppearanceDensity, AppearanceTextSize, AppearanceTheme } from '@/lib/db'

export type Theme = 'light' | 'dark'

interface AppearanceCtx {
  prefs: AppearancePrefs
  /** Resolved light/dark after applying system. */
  resolvedTheme: Theme
  setPrefs: (next: Partial<AppearancePrefs>) => void
  setTheme: (t: AppearanceTheme) => void
  toggleTheme: () => void
  ready: boolean
}

const AppearanceContext = createContext<AppearanceCtx | null>(null)

function readCookieRaw(): string | null {
  if (typeof document === 'undefined') return null
  const m = document.cookie.match(new RegExp('(?:^|; )' + APPEARANCE_COOKIE + '=([^;]*)'))
  return m ? m[1] : null
}

function writeCookie(prefs: AppearancePrefs) {
  try {
    const v = encodeURIComponent(serializeAppearanceCookie(prefs))
    const maxAge = 60 * 60 * 24 * 365
    document.cookie = APPEARANCE_COOKIE + '=' + v + '; Path=/; Max-Age=' + maxAge + '; SameSite=Lax'
  } catch {
    /* ignore */
  }
}

function applyDom(prefs: AppearancePrefs) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  const dark =
    prefs.theme === 'dark' ||
    (prefs.theme !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  root.classList.toggle('dark', dark)
  root.style.colorScheme = dark ? 'dark' : 'light'
  root.setAttribute('data-text-size', prefs.text_size)
  root.setAttribute('data-density', prefs.density)
  root.classList.toggle('reduced-motion', prefs.reduced_motion)
  root.classList.toggle('high-contrast', prefs.high_contrast)
}

function resolveTheme(prefs: AppearancePrefs): Theme {
  if (prefs.theme === 'dark') return 'dark'
  if (prefs.theme === 'light') return 'light'
  if (typeof window === 'undefined') return 'light'
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

type Listener = () => void
const listeners = new Set<Listener>()
let currentPrefs: AppearancePrefs = { ...DEFAULT_APPEARANCE }
let storeReady = false

function emit() {
  for (const l of listeners) l()
}

function subscribe(listener: Listener) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function ensureLoaded() {
  if (storeReady) return
  currentPrefs = parseAppearanceCookie(readCookieRaw())
  storeReady = true
  applyDom(currentPrefs)
}

function getClientSnapshot(): AppearancePrefs {
  ensureLoaded()
  return currentPrefs
}

function getServerSnapshot(): AppearancePrefs {
  return DEFAULT_APPEARANCE
}

function writePrefs(next: AppearancePrefs) {
  currentPrefs = next
  storeReady = true
  applyDom(next)
  writeCookie(next)
  emit()
}

async function persistToServer(prefs: AppearancePrefs) {
  try {
    await fetch('/api/settings/appearance', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(prefs),
      cache: 'no-store',
    })
  } catch {
    /* cookie already written locally */
  }
}

export function useTheme() {
  const ctx = useContext(AppearanceContext)
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider')
  return {
    theme: ctx.resolvedTheme,
    preference: ctx.prefs.theme,
    setTheme: ctx.setTheme,
    toggleTheme: ctx.toggleTheme,
    ready: ctx.ready,
    prefs: ctx.prefs,
    setPrefs: ctx.setPrefs,
  }
}

export function useAppearance() {
  const ctx = useContext(AppearanceContext)
  if (!ctx) throw new Error('useAppearance must be used inside ThemeProvider')
  return ctx
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const prefs = useSyncExternalStore(subscribe, getClientSnapshot, getServerSnapshot)
  const hydrated = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  )

  // Follow OS theme when preference is system.
  useEffect(() => {
    if (prefs.theme !== 'system') return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => applyDom(currentPrefs)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [prefs.theme])

  // Hydrate from user_settings when logged in. Cookie-only responses must not
  // overwrite local clicks (race with the mount fetch).
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch('/api/settings/appearance', { credentials: 'same-origin', cache: 'no-store' })
        if (!res.ok || cancelled) return
        const data = (await res.json()) as { prefs?: AppearancePrefs; source?: string }
        if (data.source === 'user_settings' && data.prefs && !cancelled) writePrefs(data.prefs)
      } catch {
        /* keep cookie */
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const setPrefs = useCallback((partial: Partial<AppearancePrefs>) => {
    const next = { ...getClientSnapshot(), ...partial }
    writePrefs(next)
    void persistToServer(next)
  }, [])

  const setTheme = useCallback((t: AppearanceTheme) => {
    setPrefs({ theme: t })
  }, [setPrefs])

  const toggleTheme = useCallback(() => {
    const resolved = resolveTheme(getClientSnapshot())
    setPrefs({ theme: resolved === 'dark' ? 'light' : 'dark' })
  }, [setPrefs])

  const resolvedTheme = resolveTheme(prefs)

  const value = useMemo(
    () => ({
      prefs,
      resolvedTheme,
      setPrefs,
      setTheme,
      toggleTheme,
      ready: hydrated,
    }),
    [prefs, resolvedTheme, setPrefs, setTheme, toggleTheme, hydrated],
  )

  return <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>
}

/** @deprecated use APPEARANCE_BOOT_SCRIPT — kept name for layout import stability. */
export const THEME_BOOT_SCRIPT = APPEARANCE_BOOT_SCRIPT

export type { AppearancePrefs, AppearanceTheme, AppearanceTextSize, AppearanceDensity }
