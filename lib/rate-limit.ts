/**
 * Simple in-memory rate limiter for local/demo use (login + signup).
 * Not shared across processes; fine for a single Next.js server.
 */

type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();

export function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number,
): { allowed: true } | { allowed: false; retryAfterSec: number } {
  if (process.env.RATE_LIMIT_DISABLED === "1") return { allowed: true };
  const now = Date.now();
  let bucket = buckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + windowMs };
    buckets.set(key, bucket);
  }
  bucket.count += 1;
  if (bucket.count > limit) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) };
  }
  return { allowed: true };
}

/** Client identity for rate limits: first X-Forwarded-For hop, else X-Real-IP, else "local". */
export function clientKey(req: Request, prefix: string): string {
  const xf = req.headers.get("x-forwarded-for");
  const ip = (xf?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "local").slice(0, 128);
  return prefix + ":" + ip;
}

/** Test helper — clears all buckets. */
export function resetRateLimits() {
  buckets.clear();
}

/** Login / signup: per-client window. Limits are high enough for local E2E suites but still block hammering. */
export const LOGIN_RATE = { limit: 20, windowMs: 60_000 } as const;
export const SIGNUP_RATE = { limit: 40, windowMs: 60_000 } as const;
/** Forgot password / username: tighter window (enumeration-resistant + abuse). */
export const FORGOT_RATE = { limit: 8, windowMs: 60_000 } as const;
/** Password reset redeem. */
export const RESET_RATE = { limit: 10, windowMs: 60_000 } as const;
/** Analytics batch ingest (client flush + sendBeacon). */
export const ANALYTICS_INGEST_RATE = { limit: 120, windowMs: 60_000 } as const;
