import type { PublicUser } from '@/lib/ui-types'

const COLORS = ['#18453B', '#0f766e', '#1d4ed8', '#7c3aed', '#be185d', '#b45309', '#0369a1', '#4d7c0f']

export function Avatar({
  user,
  size = 40,
}: {
  user: Pick<PublicUser, 'id' | 'display_name' | 'username' | 'avatar_url'>
  size?: number
}) {
  const initials = (user.display_name || user.username)
    .split(/\s+/)
    .map((s) => s[0])
    .join('')
    .slice(0, 2)
    .toUpperCase()
  if (user.avatar_url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- avatar_url is user-supplied http(s) or site-relative path
      <img
        src={user.avatar_url}
        alt=""
        width={size}
        height={size}
        className="inline-block shrink-0 rounded-full object-cover"
        style={{ width: size, height: size }}
        data-testid="avatar-image"
      />
    )
  }
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white"
      style={{ width: size, height: size, fontSize: size * 0.36, background: COLORS[user.id % COLORS.length] }}
      data-testid="avatar-initials"
    >
      {initials}
    </span>
  )
}

export function timeAgo(iso: string, now = Date.now()) {
  const s = Math.max(0, Math.floor((now - Date.parse(iso)) / 1000))
  if (s < 60) return 'just now'
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h`
  const d = Math.floor(h / 24)
  if (d < 7) return `${d}d`
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

export function formatDetroit(iso: string) {
  return new Date(iso).toLocaleString('en-US', { timeZone: 'America/Detroit', dateStyle: 'medium', timeStyle: 'short' }) + ' ET'
}
