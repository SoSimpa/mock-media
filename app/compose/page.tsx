'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useApp, useHoodContent } from '@/components/providers'
import { Composer } from '@/components/composer'

export default function ComposePage() {
  const { user, authReady, bumpData } = useApp()
  const router = useRouter()
  useHoodContent(
    {
      page: 'Compose',
      traces: [{
        label: 'Insert a new post',
        sql: 'INSERT INTO posts (author_id, body)\nVALUES (?, ?);  -- author_id comes from the verified JWT (sub), never from the client',
        columns: [],
        rows: [],
        note: 'CHECK constraints enforce 1-280 characters; author_id is a foreign key to users(id).',
      }],
    },
    [],
  )
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="text-2xl font-bold tracking-tight">New post</h1>
      {authReady && !user ? (
        <p className="rounded-2xl border border-slate-200 bg-white p-6 text-sm shadow-sm">
          <Link href="/login" className="font-medium text-[#18453B] hover:underline">Log in</Link> to write a post.
        </p>
      ) : (
        <Composer autoFocus onPosted={() => { bumpData(); router.push('/feed') }} />
      )}
    </div>
  )
}
