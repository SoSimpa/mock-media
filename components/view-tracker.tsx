'use client'

/**
 * IntersectionObserver view tracker.
 * - Counts a view when ≥50% visible for 1 continuous second.
 * - Accumulates dwell_ms while still visible AND document has focus.
 * - Caps dwell at 5 minutes. Batches POST /api/analytics/events;
 *   flushes via sendBeacon on visibilitychange/pagehide.
 */
import { useEffect, useRef } from 'react'

export type ViewSurface = 'feed' | 'profile' | 'post'

const VISIBLE_RATIO = 0.5
const COUNT_AFTER_MS = 1000
const DWELL_CAP_MS = 300_000
const FLUSH_MS = 4000
const MAX_BATCH = 40

interface PendingEvent {
  event_id: string
  post_id: number
  session_id: string
  surface: ViewSurface
  started_at: string
  dwell_ms: number
}

function sessionId(): string {
  try {
    const key = 'mm_view_session'
    let id = sessionStorage.getItem(key)
    if (!id || !/^[a-zA-Z0-9_-]{8,64}$/.test(id)) {
      id = 's_' + crypto.randomUUID().replace(/-/g, '').slice(0, 24)
      sessionStorage.setItem(key, id)
    }
    return id
  } catch {
    return 's_' + crypto.randomUUID().replace(/-/g, '').slice(0, 24)
  }
}

function newEventId(): string {
  return 'e_' + crypto.randomUUID().replace(/-/g, '')
}

type Queue = {
  pending: PendingEvent[]
  timer: ReturnType<typeof setTimeout> | null
}

const globalQueue: Queue = { pending: [], timer: null }

function enqueue(ev: PendingEvent) {
  globalQueue.pending.push(ev)
  if (globalQueue.pending.length >= MAX_BATCH) {
    void flushQueue(false)
    return
  }
  if (!globalQueue.timer) {
    globalQueue.timer = setTimeout(() => {
      globalQueue.timer = null
      void flushQueue(false)
    }, FLUSH_MS)
  }
}

function flushQueue(beacon: boolean) {
  if (globalQueue.timer) {
    clearTimeout(globalQueue.timer)
    globalQueue.timer = null
  }
  if (globalQueue.pending.length === 0) return
  const batch = globalQueue.pending.splice(0, MAX_BATCH)
  const body = JSON.stringify({ schema_version: 1, events: batch })
  if (beacon && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    const blob = new Blob([body], { type: 'application/json' })
    const ok = navigator.sendBeacon('/api/analytics/events', blob)
    if (ok) return
  }
  void fetch('/api/analytics/events', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body,
    keepalive: true,
  }).catch(() => {
    /* drop on network failure — educational demo */
  })
}

export function ViewTracker({
  postId,
  surface,
}: {
  postId: number
  surface: ViewSurface
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  const state = useRef({
    counted: false,
    visible: false,
    focused: typeof document !== 'undefined' ? document.hasFocus() : true,
    visibleSince: 0,
    dwellStart: 0,
    dwellMs: 0,
    eventId: null as string | null,
    startedAt: null as string | null,
    countTimer: null as ReturnType<typeof setTimeout> | null,
    flushed: false,
  })

  useEffect(() => {
    const el = ref.current
    if (!el || !Number.isFinite(postId) || postId < 1) return

    const s = state.current
    s.counted = false
    s.visible = false
    s.focused = document.hasFocus()
    s.visibleSince = 0
    s.dwellStart = 0
    s.dwellMs = 0
    s.eventId = null
    s.startedAt = null
    s.flushed = false

    function clearCountTimer() {
      if (s.countTimer) {
        clearTimeout(s.countTimer)
        s.countTimer = null
      }
    }

    function pauseDwell() {
      if (s.dwellStart > 0) {
        s.dwellMs = Math.min(DWELL_CAP_MS, s.dwellMs + (Date.now() - s.dwellStart))
        s.dwellStart = 0
      }
    }

    function resumeDwell() {
      if (s.counted && s.visible && s.focused && s.dwellStart === 0 && s.dwellMs < DWELL_CAP_MS) {
        s.dwellStart = Date.now()
      }
    }

    function emit() {
      if (!s.counted || s.flushed || !s.eventId || !s.startedAt) return
      pauseDwell()
      s.flushed = true
      enqueue({
        event_id: s.eventId,
        post_id: postId,
        session_id: sessionId(),
        surface,
        started_at: s.startedAt,
        dwell_ms: Math.min(DWELL_CAP_MS, Math.max(0, Math.floor(s.dwellMs))),
      })
    }

    function onIntersect(entries: IntersectionObserverEntry[]) {
      const entry = entries[0]
      if (!entry) return
      const nowVisible = entry.isIntersecting && entry.intersectionRatio >= VISIBLE_RATIO
      if (nowVisible === s.visible) return
      s.visible = nowVisible
      if (nowVisible) {
        s.visibleSince = Date.now()
        if (!s.counted) {
          clearCountTimer()
          s.countTimer = setTimeout(() => {
            if (!s.visible || s.counted) return
            s.counted = true
            s.eventId = newEventId()
            s.startedAt = new Date().toISOString()
            s.dwellMs = COUNT_AFTER_MS
            resumeDwell()
          }, COUNT_AFTER_MS)
        } else {
          resumeDwell()
        }
      } else {
        clearCountTimer()
        pauseDwell()
        if (s.counted && !s.flushed) emit()
      }
    }

    const io = new IntersectionObserver(onIntersect, { threshold: [0, VISIBLE_RATIO, 1] })
    io.observe(el)

    function onVisibility() {
      if (document.visibilityState === 'hidden') {
        pauseDwell()
        if (s.counted && !s.flushed) emit()
        flushQueue(true)
      } else {
        s.focused = document.hasFocus()
        resumeDwell()
      }
    }

    function onFocus() {
      s.focused = true
      resumeDwell()
    }
    function onBlur() {
      s.focused = false
      pauseDwell()
    }
    function onPageHide() {
      pauseDwell()
      if (s.counted && !s.flushed) emit()
      flushQueue(true)
    }

    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', onFocus)
    window.addEventListener('blur', onBlur)
    window.addEventListener('pagehide', onPageHide)

    return () => {
      clearCountTimer()
      pauseDwell()
      if (s.counted && !s.flushed) emit()
      io.disconnect()
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('pagehide', onPageHide)
    }
  }, [postId, surface])

  // Absolute inset so IntersectionObserver has a real box (display:contents would not).
  return (
    <div
      ref={ref}
      data-testid="view-tracker"
      data-post-id={postId}
      data-surface={surface}
      className="pointer-events-none absolute inset-0"
      aria-hidden
    />
  )
}
