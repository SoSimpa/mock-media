'use client'

import { useRef, useState } from 'react'
import { Film, ImagePlus, Send, X } from 'lucide-react'
import { Avatar } from './ui'
import { RichText } from './rich-text'
import { useApp } from './providers'
import { getApi } from '@/lib/ui-api'
import type { PostView } from '@/lib/ui-types'

const MAX = 280
/** Keep in sync with lib/uploads.ts ceilings (client-side early reject). */
const MAX_IMAGE_BYTES = 2 * 1024 * 1024
const MAX_VIDEO_BYTES = 50 * 1024 * 1024
const ACCEPT_MEDIA =
  'image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm'

type PendingMedia = {
  file: File
  previewUrl: string
  kind: 'image' | 'video'
}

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
  const [pending, setPending] = useState<PendingMedia[]>([])
  const fileRef = useRef<HTMLInputElement>(null)
  if (!user) return null
  const left = MAX - body.length

  function clearMedia() {
    for (const p of pending) URL.revokeObjectURL(p.previewUrl)
    setPending([])
    if (fileRef.current) fileRef.current.value = ''
  }

  function onPickFile(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? [])
    if (files.length === 0) return
    const next: PendingMedia[] = [...pending]
    for (const file of files) {
      if (next.length >= 8) break
      const kind = file.type.startsWith('video/') ? 'video' : 'image'
      const max = kind === 'video' ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES
      if (file.size > max) {
        setError(
          kind === 'video'
            ? 'Video must be at most 50 MB'
            : 'Image must be at most 2 MB',
        )
        if (fileRef.current) fileRef.current.value = ''
        return
      }
      if (kind === 'image' && !file.type.startsWith('image/')) {
        setError('File must be a JPEG, PNG, WebP, or GIF image')
        if (fileRef.current) fileRef.current.value = ''
        return
      }
      if (kind === 'video' && file.type !== 'video/mp4' && file.type !== 'video/webm') {
        setError('File must be an MP4 or WebM video')
        if (fileRef.current) fileRef.current.value = ''
        return
      }
      next.push({
        file,
        previewUrl: URL.createObjectURL(file),
        kind,
      })
    }
    setPending(next)
    setError(null)
    if (fileRef.current) fileRef.current.value = ''
  }

  function removeAt(index: number) {
    setPending((prev) => {
      const copy = [...prev]
      const [removed] = copy.splice(index, 1)
      if (removed) URL.revokeObjectURL(removed.previewUrl)
      return copy
    })
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const hadUpload = pending.length > 0
      const uploaded: Array<{
        kind: 'image' | 'video'
        path: string
        mime: string
        position: number
        bytes: number | null
        duration_ms: number | null
        poster_path: string | null
      }> = []

      for (let i = 0; i < pending.length; i++) {
        const item = pending[i]!
        const up = await getApi().uploadImage(item.file, 'post')
        setActionTraces(up.trace)
        uploaded.push({
          kind: up.kind,
          path: up.media_path,
          mime: up.media_mime,
          position: i,
          bytes: up.bytes,
          duration_ms: up.duration_ms,
          poster_path: up.poster_path,
        })
      }

      const primary = uploaded[0]
      const p = await getApi().createPost(body, {
        media_path: primary?.path ?? null,
        media_mime: primary?.mime ?? null,
        quote_of_post_id: quoteOf?.id ?? null,
        media: uploaded.length > 0 ? uploaded : null,
      })
      setBody('')
      clearMedia()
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
          {pending.length > 0 && (
            <div className="mt-2 grid gap-2 sm:grid-cols-2" data-testid="composer-media-preview">
              {pending.map((item, index) => (
                <div key={item.previewUrl} className="relative">
                  {item.kind === 'video' ? (
                    <video
                      src={item.previewUrl}
                      data-testid="composer-video-preview"
                      className="max-h-48 w-full rounded-xl border border-slate-200 bg-black object-contain"
                      muted
                      playsInline
                      controls
                      preload="metadata"
                    />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={item.previewUrl}
                      alt=""
                      data-testid="composer-image-preview"
                      className="max-h-48 w-full rounded-xl border border-slate-200 object-cover"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => removeAt(index)}
                    aria-label="Remove media"
                    className="absolute right-2 top-2 rounded-full bg-white/90 p-1 text-slate-600 shadow hover:bg-white"
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
          {error && <p className="mt-1 text-sm text-rose-600">{error}</p>}
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] text-slate-400">
              INSERT INTO posts …; INSERT INTO media …
              {quoteOf ? ' (quote)' : ''}
            </span>
            <div className="flex items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept={ACCEPT_MEDIA}
                multiple
                className="hidden"
                data-testid="composer-image-input"
                onChange={onPickFile}
              />
              <button
                type="button"
                data-testid="composer-attach-image"
                onClick={() => fileRef.current?.click()}
                className="rounded-full p-2 text-slate-500 hover:bg-slate-100 hover:text-[#18453B]"
                title="Attach image or video"
                aria-label="Attach image or video"
              >
                <ImagePlus size={18} />
              </button>
              <button
                type="button"
                data-testid="composer-attach-video"
                onClick={() => fileRef.current?.click()}
                className="rounded-full p-2 text-slate-500 hover:bg-slate-100 hover:text-[#18453B]"
                title="Attach video (mp4/webm)"
                aria-label="Attach video"
              >
                <Film size={18} />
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
