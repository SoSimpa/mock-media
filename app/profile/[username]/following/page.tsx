'use client'

import { use } from 'react'
import { FollowListPage } from '@/components/follow-list'

export default function FollowingPage({ params }: { params: Promise<{ username: string }> }) {
  const { username } = use(params)
  return <FollowListPage username={username} mode="following" />
}
