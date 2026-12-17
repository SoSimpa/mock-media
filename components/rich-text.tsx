'use client'

import Link from 'next/link'
import { Fragment, type ReactNode } from 'react'

/** Match @mentions and #hashtags the same way the server extracts them. */
const TOKEN_RE = /(@[a-z0-9_]{3,30})|(#[a-z0-9_]{1,50})/gi

/**
 * Render post/comment body with @mentions → /profile/:user and #hashtags → /hashtag/:tag.
 * No link-preview fetches (arbitrary URL fetching is deferred / skipped).
 */
export function RichText({ text, className }: { text: string; className?: string }) {
  const parts: ReactNode[] = []
  let last = 0
  let key = 0
  for (const match of text.matchAll(TOKEN_RE)) {
    const idx = match.index ?? 0
    if (idx > last) parts.push(<Fragment key={key++}>{text.slice(last, idx)}</Fragment>)
    const token = match[0]
    if (token.startsWith('@')) {
      const username = token.slice(1).toLowerCase()
      parts.push(
        <Link
          key={key++}
          href={'/profile/' + username}
          className="font-medium text-[#18453B] hover:underline"
          data-testid="mention-link"
          onClick={(e) => e.stopPropagation()}
        >
          @{username}
        </Link>,
      )
    } else {
      const tag = token.slice(1).toLowerCase()
      parts.push(
        <Link
          key={key++}
          href={'/hashtag/' + encodeURIComponent(tag)}
          className="font-medium text-[#18453B] hover:underline"
          data-testid="hashtag-link"
          onClick={(e) => e.stopPropagation()}
        >
          #{tag}
        </Link>,
      )
    }
    last = idx + token.length
  }
  if (last < text.length) parts.push(<Fragment key={key++}>{text.slice(last)}</Fragment>)
  return (
    <span className={className} data-testid="rich-text">
      {parts}
    </span>
  )
}
