'use client'

import type { MediaItem } from '@/lib/ui-types'

/** Renders post attachments. Video uses HTML5 controls with muted default (no autoplay sound). */
export function PostMediaList({ media }: { media: MediaItem[] }) {
  if (!media || media.length === 0) return null
  return (
    <div className="mt-2 space-y-2" data-testid="post-media-list">
      {media.map((m) =>
        m.kind === 'video' || m.mime.startsWith('video/') ? (
          <video
            key={m.id}
            data-testid="post-video"
            data-mime={m.mime}
            controls
            playsInline
            preload="metadata"
            // muted + no autoPlay: user gesture required for sound
            poster={m.poster_url ?? undefined}
            className="max-h-96 w-full rounded-xl border border-slate-200 bg-black object-contain"
            src={m.url}
          >
            <a href={m.url}>Download video</a>
          </video>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- local /api/media URLs
          <img
            key={m.id}
            src={m.url}
            alt=""
            data-testid="post-media"
            data-mime={m.mime}
            className="max-h-80 w-full rounded-xl border border-slate-200 object-cover"
          />
        ),
      )}
    </div>
  )
}
