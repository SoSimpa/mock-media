'use client'

import { createContext, useCallback, useContext, useMemo, useSyncExternalStore, type ReactNode } from 'react'

export type Theme = 'light' | 'dark'

interface ThemeCtx {
  theme: Theme
  setTheme: (t: Theme) => void
  toggleTheme: () => void
  ready: boolean
}

const ThemeContext = createContext<ThemeCtx | null>(null)
const STORAGE_KEY = 'mm-theme'

function applyThemeClass(theme: Theme) {
  if (typeof document === 'undefined') return
  document.documentElement.classList.toggle('dark', theme === 'dark')
  document.documentElement.style.colorScheme = theme
}

function readStoredTheme(): Theme | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY)
    if (v === 'dark' || v === 'light') return v
  } catch {
    /* ignore */
  }
  return null
}

function systemTheme(): Theme {
  if (typeof window === 'undefined') return 'light'
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function resolveTheme(): Theme {
  return readStoredTheme() ?? systemTheme()
}

type Listener = () => void
const listeners = new Set<Listener>()
let currentTheme: Theme = 'light'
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

function getClientSnapshot(): Theme {
  if (!storeReady) {
    currentTheme = resolveTheme()
    storeReady = true
    applyThemeClass(currentTheme)
  }
  return currentTheme
}

function getServerSnapshot(): Theme {
  return 'light'
}

function writeTheme(theme: Theme) {
  currentTheme = theme
  storeReady = true
  applyThemeClass(theme)
  try {
    localStorage.setItem(STORAGE_KEY, theme)
  } catch {
    /* ignore */
  }
  emit()
}

export function useTheme() {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider')
  return ctx
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const theme = useSyncExternalStore(subscribe, getClientSnapshot, getServerSnapshot)
  const hydrated = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  )

  const setTheme = useCallback((t: Theme) => {
    writeTheme(t)
  }, [])

  const toggleTheme = useCallback(() => {
    writeTheme(getClientSnapshot() === 'dark' ? 'light' : 'dark')
  }, [])

  const value = useMemo(
    () => ({ theme, setTheme, toggleTheme, ready: hydrated }),
    [theme, setTheme, toggleTheme, hydrated],
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

/** Inline script for root layout: apply theme before paint to avoid a flash. */
export const THEME_BOOT_SCRIPT = `(function(){try{var t=localStorage.getItem('${STORAGE_KEY}');var d=t==='dark'||(t!=='light'&&window.matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d);document.documentElement.style.colorScheme=d?'dark':'light'}catch(e){}})();`
