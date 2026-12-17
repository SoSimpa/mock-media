/**
 * Client-safe password strength scoring (mirrors lib/auth scorePassword).
 * Do not import lib/auth from Client Components — it reads JWT_SECRET.
 */

export type PasswordStrength = {
  score: 0 | 1 | 2 | 3 | 4
  label: 'too weak' | 'weak' | 'fair' | 'strong' | 'very strong'
  ok: boolean
  checks: {
    length: boolean
    lower: boolean
    upper: boolean
    digit: boolean
    special: boolean
  }
}

function byteLength(plain: string): number {
  return new TextEncoder().encode(plain).length
}

export function scorePassword(plain: string): PasswordStrength {
  const checks = {
    length: byteLength(plain) >= 8,
    lower: /[a-z]/.test(plain),
    upper: /[A-Z]/.test(plain),
    digit: /[0-9]/.test(plain),
    special: /[^A-Za-z0-9]/.test(plain),
  }
  const classes = [checks.lower, checks.upper, checks.digit, checks.special].filter(Boolean).length
  let score: 0 | 1 | 2 | 3 | 4 = 0
  if (checks.length) {
    if (classes <= 1) score = 1
    else if (classes === 2) score = 2
    else if (classes === 3) score = 3
    else score = 4
    if (byteLength(plain) >= 14 && score < 4) score = (score + 1) as 2 | 3 | 4
  }
  const labels = ['too weak', 'weak', 'fair', 'strong', 'very strong'] as const
  return { score, label: labels[score], ok: score >= 3 && checks.length, checks }
}
