import { redirect } from 'next/navigation'

/** Legacy /hashtag/:tag → /tags/:tag */
export default async function HashtagRedirect({ params }: { params: Promise<{ tag: string }> }) {
  const { tag } = await params
  redirect('/tags/' + encodeURIComponent(tag))
}
