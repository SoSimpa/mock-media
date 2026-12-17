'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useApp } from './providers'
import { useTheme } from './theme-provider'

const SHORTCUTS: { keys: string; action: string }[] = [
  { keys: '?', action: 'Show this help' },
  { keys: 'U', action: 'Toggle Under the Hood' },
  { keys: 'D', action: 'Toggle dark mode' },
  { keys: 'G then F', action: 'Go to feed' },
  { keys: 'G then C', action: 'Go to compose' },
  { keys: 'G then L', action: 'Go to lessons' },
  { keys: 'G then S', action: 'Go to schema explorer' },
  { keys: 'Esc', action: 'Close help / Under the Hood' },
]

function isTypingTarget(el: EventTarget | null) {
  if (!(el instanceof HTMLElement)) return false
  const tag = el.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (el.isContentEditable) return true
  return Boolean(el.closest('[contenteditable="true"]'))
}

export function KeyboardShortcuts() {
  const router = useRouter()
  const { hoodOpen, setHoodOpen } = useApp()
  const { toggleTheme } = useTheme()
  const [open, setOpen] = useState(false)
  const [pendingG, setPendingG] = useState(false)

  useEffect(() => {
    function onOpenHelp() {
      setOpen(true)
    }
    window.addEventListener('mm:shortcuts-help', onOpenHelp)
    return () => window.removeEventListener('mm:shortcuts-help', onOpenHelp)
  }, [])

  useEffect(() => {
    let gTimer: ReturnType<typeof setTimeout> | undefined

    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (isTypingTarget(e.target)) return

      const key = e.key
      if (key === 'Escape') {
        if (open) {
          e.preventDefault()
          setOpen(false)
          return
        }
        if (hoodOpen) {
          e.preventDefault()
          setHoodOpen(false)
          return
        }
        setPendingG(false)
        return
      }

      if (key === '?' || (key === '/' && e.shiftKey)) {
        e.preventDefault()
        setOpen((v) => !v)
        setPendingG(false)
        return
      }

      if (key === 'u' || key === 'U') {
        e.preventDefault()
        setHoodOpen(!hoodOpen)
        setPendingG(false)
        return
      }

      if (key === 'd' || key === 'D') {
        e.preventDefault()
        toggleTheme()
        setPendingG(false)
        return
      }

      if (key === 'g' || key === 'G') {
        e.preventDefault()
        setPendingG(true)
        clearTimeout(gTimer)
        gTimer = setTimeout(() => setPendingG(false), 1500)
        return
      }

      if (pendingG) {
        const map: Record<string, string> = {
          f: '/feed',
          F: '/feed',
          c: '/compose',
          C: '/compose',
          l: '/learn',
          L: '/learn',
          s: '/schema',
          S: '/schema',
        }
        const href = map[key]
        if (href) {
          e.preventDefault()
          router.push(href)
        }
        setPendingG(false)
        clearTimeout(gTimer)
      }
    }

    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      clearTimeout(gTimer)
    }
  }, [hoodOpen, open, pendingG, router, setHoodOpen, toggleTheme])

  return (
    <>
      {pendingG && (
        <div
          className="pointer-events-none fixed bottom-20 left-1/2 z-50 -translate-x-1/2 rounded-full border border-border bg-surface px-3 py-1 text-xs font-medium text-muted shadow-sm md:bottom-6"
          data-testid="shortcut-g-pending"
          role="status"
        >
          Go to… (f / c / l / s)
        </div>
      )}

      {open && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="shortcuts-title"
          data-testid="shortcuts-help"
          onClick={() => setOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-border bg-surface p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="shortcuts-title" className="text-lg font-semibold text-foreground">
                  Keyboard shortcuts
                </h2>
                <p className="mt-1 text-sm text-muted">Ignored while typing in inputs.</p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg px-2 py-1 text-sm text-muted hover:bg-surface-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
              >
                Esc
              </button>
            </div>
            <ul className="mt-4 space-y-2">
              {SHORTCUTS.map((s) => (
                <li key={s.keys} className="flex items-center justify-between gap-3 text-sm">
                  <span className="text-foreground">{s.action}</span>
                  <kbd className="rounded-md border border-border bg-surface-muted px-2 py-0.5 font-mono text-[12px] text-foreground">
                    {s.keys}
                  </kbd>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </>
  )
}
