'use client'

import { useHoodContent } from './providers'

/** Publishes a lightweight Under the Hood page label for lesson routes. */
export function LearnHood({ title }: { title: string }) {
  useHoodContent({ page: 'Lesson: ' + title, traces: [] }, [title])
  return null
}
