'use client'

import { useRef, useState } from 'react'
import { ImagePlus, Send, X } from 'lucide-react'
import { Avatar } from './ui'
import { RichText } from './rich-text'
import { useApp } from './providers'
import { getApi } from '@/lib/ui-api'
import type { PostView } from '@/lib/ui-types'

const MAX = 280

export function Composer({
  onPosted,
  autoFocus,
  quoteOf,
  onClearQuote,
}: {
  onPosted?: (p: PostView) => void
  autoFocus?: boolean
  quoteOf?: PostView | null
  onClearQuote?: () => void
}) {
  const { user, setActionTraces, setHoodOpen } = useApp()
  const [body, setBody] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [pendingFile, setPendingFile] = useState<File | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  if (!user) return null
  const left = MAX - body.length

  function clearImage() {
    setPendingFile(null)
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    setPreviewUrl(null)
    if (fileRef.current) fileRef.current.value = ''
  }

  function onPickFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    setPendingFile(file)
    setPreviewUrl(URL.createObjectURL(file))
    setError(null)
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      let media_path: string | null = null
      let media_mime: string | null = null
      const hadUpload = !!pendingFile
      if (pendingFile) {
        const up = await getApi().uploadImage(pendingFile, 'post')
        media_path = up.media_path
        media_mime = up.media_mime
        setActionTraces(up.trace)
      }
      const p = await getApi().createPost(body, {
        media_path,
        media_mime,
        quote_of_post_id: quoteOf?.id ?? null,
      })
      setBody('')
      clearImage()
      onClearQuote?.()
      if (hadUpload) setHoodOpen(true)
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
          {quoteOf && (
            <div data-testid="quote-target" className="mb-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-xs font-medium text-slate-500">Quoting @{quoteOf.author.username}</p>
                  <p className="mt-1 line-clamp-3 text-slate-800">
                    <RichText text={quoteOf.body} />
                  </p>
                </div>
                {onClearQuote && (
                  <button type="button" onClick={onClearQuote} aria-label="Clear quote" className="rounded p-1 text-slate-400 hover:bg-slate-200">
                    <X size={14} />
                  </button>
                )}
              </div>
            </div>
          )}
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            maxLength={MAX}
            rows={3}
            autoFocus={autoFocus}
            placeholder={quoteOf ? 'Add a comment…' : 'What are you querying today?'}
            aria-label="Post body"
            className="w-full resize-none rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[15px] outline-none focus:border-[#18453B] focus:bg-white focus:ring-2 focus:ring-[#18453B]/15"
          />
          {previewUrl && (
            <div className="relative mt-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={previewUrl} alt="" data-testid="composer-image-preview" className="max-h-48 rounded-xl border border-slate-200 object-cover" />
              <button
                type="button"
                onClick={clearImage}
                aria-label="Remove image"
                className="absolute right-2 top-2 rounded-full bg-white/90 p-1 text-slate-600 shadow hover:bg-white"
              >
                <X size={14} />
              </button>
            </div>
          )}
          {error && <p className="mt-1 text-sm text-rose-600">{error}</p>}
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] text-slate-400">
              INSERT INTO posts (author_id, body{pendingFile ? ', media_path' : ''}
              {quoteOf ? ', quote_of_post_id' : ''}) …
            </span>
            <div className="flex items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                className="hidden"
                data-testid="composer-image-input"
                onChange={onPickFile}
              />
              <button
                type="button"
                data-testid="composer-attach-image"
                onClick={() => fileRef.current?.click()}
                className="rounded-full p-2 text-slate-500 hover:bg-slate-100 hover:text-[#18453B]"
                title="Attach image"
                aria-label="Attach image"
              >
                <ImagePlus size={18} />
              </button>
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
