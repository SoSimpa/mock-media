'use client'

import { useState } from 'react'
import { Send } from 'lucide-react'
import { Avatar } from './ui'
import { useApp } from './providers'
import { getApi } from '@/lib/ui-api'
import type { PostView } from '@/lib/ui-types'

const MAX = 280

export function Composer({ onPosted, autoFocus }: { onPosted?: (p: PostView) => void; autoFocus?: boolean }) {
  const { user } = useApp()
  const [body, setBody] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (!user) return null
  const left = MAX - body.length

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const p = await getApi().createPost(body)
      setBody('')
      onPosted?.(p)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not post.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} data-testid="composer" className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex gap-3">
        <Avatar user={user} />
        <div className="flex-1">
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            maxLength={MAX}
            rows={3}
            autoFocus={autoFocus}
            placeholder="What are you querying today?"
            aria-label="Post body"
            className="w-full resize-none rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[15px] outline-none focus:border-[#18453B] focus:bg-white focus:ring-2 focus:ring-[#18453B]/15"
          />
          {error && <p className="mt-1 text-sm text-rose-600">{error}</p>}
          <div className="mt-2 flex items-center justify-between">
            <span className="font-mono text-[11px] text-slate-400">INSERT INTO posts (author_id, body) VALUES ({user.id}, ?)</span>
            <div className="flex items-center gap-3">
              <span className={'text-xs ' + (left < 20 ? 'text-amber-600' : 'text-slate-400')}>{left}</span>
              <button
                type="submit"
                disabled={busy || !body.trim()}
                className="flex items-center gap-1.5 rounded-full bg-[#18453B] px-4 py-1.5 text-sm font-semibold text-white hover:bg-[#12352d] disabled:opacity-40"
              >
                <Send size={14} /> Post
              </button>
            </div>
          </div>
        </div>
      </div>
    </form>
  )
}
