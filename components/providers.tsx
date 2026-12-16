'use client'

import { createContext, useCallback, useSyncExternalStore, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { getApi, type HashTrace, type JwtInspect } from '@/lib/ui-api'
import type { PublicUser, QueryTrace } from '@/lib/ui-types'

export interface HashBreakdown {
  plaintextLength: number
  hash: string
  source: 'signup-preview' | 'signup-stored' | 'users-table'
  username?: string
  /** Parts as reported by the API (signup under_the_hood), when available. */
  server?: HashTrace
}

export interface HoodState {
  page: string
  traces: QueryTrace[]
  hash?: HashBreakdown | null
}

interface Ctx {
  user: PublicUser | null
  authReady: boolean
  refreshUser: () => Promise<void>
  /** Decoded cookie JWT as reported by GET /api/auth/inspect (server-side read of the httpOnly cookie). */
  jwt: JwtInspect | null
  hoodOpen: boolean
  setHoodOpen: (v: boolean) => void
  hood: HoodState
  setHood: (h: HoodState) => void
  dataVersion: number
  bumpData: () => void
  /** Traces for the latest write action (delete post, reply), shown above the page traces in Under the Hood. */
  actionTraces: QueryTrace[]
  setActionTraces: (t: QueryTrace[]) => void
}

const AppCtx = createContext<Ctx | null>(null)
const noopSubscribe = () => () => {}

export function useApp() {
  const c = useContext(AppCtx)
  if (!c) throw new Error('useApp must be used inside <Providers>')
  return c
}

// UI preference only (panel open/closed). No auth or identity data is stored in the browser.
const HOOD_KEY = 'mock-media.ui.hood-open'

export function Providers({ children }: { children: ReactNode }) {
  const api = getApi()
  const [user, setUser] = useState<PublicUser | null>(null)
  const [authReady, setAuthReady] = useState(false)
  const [jwt, setJwt] = useState<JwtInspect | null>(null)
  const [hoodOpen, setHoodOpenState] = useState(false)
  const [hood, setHood] = useState<HoodState>({ page: 'Home', traces: [] })
  const [dataVersion, setDataVersion] = useState(0)
  const [actionTraces, setActionTraces] = useState<QueryTrace[]>([])

  const refreshUser = useCallback(async () => {
    const [u, j] = await Promise.all([api.me(), api.inspectJwt()])
    setUser(u)
    setJwt(j)
    setAuthReady(true)
  }, [api])

  useEffect(() => {
    const t = setTimeout(() => {
      try {
        setHoodOpenState(localStorage.getItem(HOOD_KEY) === '1')
      } catch {
        /* ignore */
      }
      void refreshUser()
    }, 0)
    return () => clearTimeout(t)
  }, [refreshUser])

  // Re-check the session when the token's exp passes, so the UI reflects server-side expiry.
  useEffect(() => {
    const exp = jwt?.payload && typeof jwt.payload.exp === 'number' ? jwt.payload.exp : null
    if (jwt?.token_state !== 'valid' || exp == null) return
    const ms = Math.max(0, exp * 1000 - Date.now()) + 1000
    const t = setTimeout(() => void refreshUser(), Math.min(ms, 2 ** 31 - 1))
    return () => clearTimeout(t)
  }, [jwt, refreshUser])

  const setHoodOpen = useCallback((v: boolean) => {
    setHoodOpenState(v)
    try {
      localStorage.setItem(HOOD_KEY, v ? '1' : '0')
    } catch {
      /* ignore */
    }
  }, [])

  const bumpData = useCallback(() => setDataVersion((v) => v + 1), [])

  // false during SSR + hydration, true afterwards: keeps client-only state out of the hydration pass.
  const hydrated = useSyncExternalStore(noopSubscribe, () => true, () => false)

  const value = useMemo(
    () => ({
      user,
      authReady: authReady && hydrated,
      refreshUser,
      jwt,
      hoodOpen: hoodOpen && hydrated,
      setHoodOpen,
      hood,
      setHood,
      dataVersion,
      bumpData,
      actionTraces,
      setActionTraces,
    }),
    [user, authReady, hydrated, refreshUser, jwt, hoodOpen, setHoodOpen, hood, dataVersion, bumpData, actionTraces],
  )
  return <AppCtx.Provider value={value}>{children}</AppCtx.Provider>
}

/** Pages call this to publish what the Under the Hood panel should show. */
export function useHoodContent(state: HoodState, deps: unknown[]) {
  const { setHood } = useApp()
  useEffect(() => {
    setHood(state)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
}
