/**
 * lib/auth.ts — password hashing (bcryptjs) and JWT (jose, HS256).
 * Owner: Database Manager. SERVER ONLY: never import from a Client Component
 * (it reads JWT_SECRET).
 *
 * Password hashing
 * - bcrypt is a slow, salted, one-way hash designed for passwords.
 * - A random 16-byte salt is generated per password and stored INSIDE the hash
 *   string, so no separate salt column is needed. The salt is not secret; its
 *   job is to make identical passwords produce different hashes and to defeat
 *   precomputed (rainbow) tables.
 * - The cost factor is the log2 of the iteration count: cost 10 = 2^10 = 1024
 *   rounds of key setup. Each +1 doubles the work, which slows brute force.
 * - Stored format (60 chars): $2b$ 10$ <22-char salt><31-char digest>
 *                             alg  cost
 * - Plaintext passwords are never stored or logged.
 *
 * JWT
 * - Signed with HS256 using JWT_SECRET (.env.local). Stored by the API routes in
 *   an httpOnly cookie so browser JS cannot read it.
 * - Minimal payload: sub (user id as string), username, tv (token_version),
 *   iss, iat, exp. No email, password, or hash. JWTs are signed, NOT encrypted.
 * - token_version (tv) is stored on users and bumped on password change/reset
 *   so other sessions with an older tv fail verification.
 */
import bcrypt from "bcryptjs";
import { createHash, randomBytes } from "node:crypto";
import { SignJWT, jwtVerify, decodeJwt, decodeProtectedHeader, errors as joseErrors } from "jose";

export const BCRYPT_COST = 10;
export const JWT_ALG = "HS256" as const;
export const JWT_ISSUER = "mock-media";
export const JWT_TTL_SECONDS = 60 * 60; // 1 hour
export const AUTH_COOKIE = "ms_token";
/** Appearance prefs cookie (readable by JS + inline boot script; not a secret). */
export const APPEARANCE_COOKIE = "mm_prefs";
/** Password reset tokens expire after 30 minutes. */
export const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;

/** Cookie options for API routes: httpOnly so document.cookie / JS cannot read it. */
export const AUTH_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/",
  secure: process.env.NODE_ENV === "production",
  maxAge: JWT_TTL_SECONDS,
};

// ---------------------------------------------------------------------------
// Passwords
// ---------------------------------------------------------------------------

export interface HashBreakdown {
  algorithm: "bcrypt";
  version: string; // e.g. "2b"
  cost: number; // e.g. 10
  salt: string; // 22 bcrypt-base64 chars (16 bytes)
  digest: string; // 31 bcrypt-base64 chars (23 bytes)
  hash: string; // the full 60-char string stored in users.password_hash
}

/** Split a bcrypt hash string into its parts, for the Under the Hood panel. */
export function describeHash(hash: string): HashBreakdown {
  const m = /^\$(2[aby])\$(\d{2})\$([./A-Za-z0-9]{22})([./A-Za-z0-9]{31})$/.exec(hash);
  if (!m) throw new Error("Not a bcrypt hash");
  return {
    algorithm: "bcrypt",
    version: m[1],
    cost: Number(m[2]),
    salt: m[3],
    digest: m[4],
    hash,
  };
}

export const PASSWORD_MIN_BYTES = 8;
/** bcrypt only uses the first 72 bytes of a password; longer input is silently truncated. */
export const PASSWORD_MAX_BYTES = 72;

export class PasswordError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PasswordError";
  }
}

/** UTF-8 byte length (bcrypt's 72 limit is in bytes, not characters: an emoji is 4 bytes). */
export function passwordByteLength(plain: string): number {
  return new TextEncoder().encode(plain).length;
}

/** Returns an error message if the password is not 8-72 UTF-8 bytes, otherwise null. */
export function validatePassword(plain: unknown): string | null {
  if (typeof plain !== "string") return "Password must be text";
  const n = passwordByteLength(plain);
  if (n < PASSWORD_MIN_BYTES) return "Password must be at least 8 bytes";
  if (n > PASSWORD_MAX_BYTES) return "Password must be at most 72 bytes";
  return null;
}

export type PasswordStrength = {
  score: 0 | 1 | 2 | 3 | 4;
  label: "too weak" | "weak" | "fair" | "strong" | "very strong";
  ok: boolean;
  checks: {
    length: boolean;
    lower: boolean;
    upper: boolean;
    digit: boolean;
    special: boolean;
  };
};

/**
 * Score a password for change/reset flows. Signup still accepts 8–72 bytes
 * (demo accounts use password123); change/reset require score >= 3 ("strong").
 */
export function scorePassword(plain: string): PasswordStrength {
  const checks = {
    length: passwordByteLength(plain) >= PASSWORD_MIN_BYTES,
    lower: /[a-z]/.test(plain),
    upper: /[A-Z]/.test(plain),
    digit: /[0-9]/.test(plain),
    special: /[^A-Za-z0-9]/.test(plain),
  };
  const classes = [checks.lower, checks.upper, checks.digit, checks.special].filter(Boolean).length;
  let score: 0 | 1 | 2 | 3 | 4 = 0;
  if (checks.length) {
    if (classes <= 1) score = 1;
    else if (classes === 2) score = 2;
    else if (classes === 3) score = 3;
    else score = 4;
    if (passwordByteLength(plain) >= 14 && score < 4) score = (score + 1) as 2 | 3 | 4;
  }
  const labels = ["too weak", "weak", "fair", "strong", "very strong"] as const;
  return { score, label: labels[score], ok: score >= 3 && checks.length, checks };
}

/** Change/reset: 8–72 bytes AND strength score >= 3. */
export function validateStrongPassword(plain: unknown): string | null {
  const basic = validatePassword(plain);
  if (basic) return basic;
  const s = scorePassword(plain as string);
  if (!s.ok) {
    return "Password needs upper, lower, and a digit or symbol (score ≥ strong)";
  }
  return null;
}

/** SHA-256 hex of a reset token (store only the hash). */
export function hashResetToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Cryptographically random URL-safe reset token (raw secret for the email link). */
export function generateResetToken(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * /dev/outbox and related APIs: non-production always, or DEBUG_ENDPOINTS=1
 * (so local e2e against `next start` can opt in). Never implied in real prod
 * without the debug flag.
 */
export function devOutboxEnabled(): boolean {
  if (process.env.NODE_ENV !== "production") return true;
  return process.env.DEBUG_ENDPOINTS === "1";
}

/**
 * Hash a plaintext password with bcrypt, cost 10, fresh random salt.
 * Throws PasswordError unless the password is 8-72 UTF-8 bytes (bcrypt truncates at 72).
 */
export async function hashPassword(plain: string): Promise<string> {
  const problem = validatePassword(plain);
  if (problem) throw new PasswordError(problem);
  return bcrypt.hash(plain, BCRYPT_COST);
}

/** Same as hashPassword, but also returns the salt/cost breakdown for display. */
export async function hashPasswordWithDetails(
  plain: string,
): Promise<{ hash: string; details: HashBreakdown }> {
  const hash = await hashPassword(plain);
  return { hash, details: describeHash(hash) };
}

/** Constant-time comparison of a candidate password against a stored bcrypt hash. */
export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  if (typeof plain !== "string" || passwordByteLength(plain) > PASSWORD_MAX_BYTES) return false;
  if (!/^\$2[aby]\$\d{2}\$/.test(hash)) return false;
  return bcrypt.compare(plain, hash);
}

// ---------------------------------------------------------------------------
// Input validation helpers for API routes
// ---------------------------------------------------------------------------

/**
 * Stricter email check than the schema CHECK: lowercase, one @, local part and
 * dot-separated domain labels of safe characters, TLD of 2+ letters.
 */
export function isValidEmail(email: unknown): boolean {
  if (typeof email !== "string") return false;
  const e = email.trim().toLowerCase();
  if (e.length < 6 || e.length > 254 || e.includes("..")) return false;
  return /^[a-z0-9_%+-]+(?:\.[a-z0-9_%+-]+)*@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}$/.test(e);
}

export function isValidUsername(username: unknown): boolean {
  return typeof username === "string" && /^[a-z0-9_]{3,30}$/.test(username.trim().toLowerCase());
}

/** avatar_url allow-list: http:// or https:// URL, or a site-relative path starting with a single "/". No backslashes, whitespace, or control characters. */
export function isValidAvatarUrl(url: unknown): boolean {
  if (url === null || url === undefined || url === "") return true; // optional
  if (typeof url !== "string" || url.length > 2048) return false;
  if (/[\s\u0000-\u001f\u007f<>"'`]/.test(url) || /[^\x20-\x7e]/.test(url)) return false;
  // Backslashes: browsers treat "\" as "/" in URLs, so "/\\evil.com" would become "//evil.com".
  if (url.includes("\\")) return false;
  if (url.startsWith("//")) return false;
  if (url.startsWith("/")) return url.length > 1;
  try {
    const u = new URL(url);
    return (u.protocol === "http:" || u.protocol === "https:") && u.hostname.length > 0;
  } catch {
    return false;
  }
}

/**
 * Educational debug endpoints (e.g. GET /api/debug/users-table) are enabled only
 * when DEBUG_ENDPOINTS=1 AND NODE_ENV !== "production". Routes return 404 otherwise.
 */
export function debugEndpointsEnabled(): boolean {
  return process.env.DEBUG_ENDPOINTS === "1" && process.env.NODE_ENV !== "production";
}

// ---------------------------------------------------------------------------
// JWT
// ---------------------------------------------------------------------------

export interface JwtPayload {
  sub: string; // user id, as a string
  username: string;
  /** token_version from users.token_version at issue time. */
  tv: number;
  iss: string;
  iat: number;
  exp: number;
}

export interface SignedJwt {
  token: string;
  header: { alg: string; typ: string; [k: string]: unknown };
  payload: JwtPayload;
}

function secretKey(): Uint8Array {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("JWT_SECRET is missing or shorter than 32 characters (set it in .env.local)");
  }
  return new TextEncoder().encode(secret);
}

/** Sign a session JWT for a user. Returns the token plus decoded header/payload for display. */
export async function signJwt(
  user: { id: number; username: string; token_version?: number },
  ttlSeconds: number = JWT_TTL_SECONDS,
): Promise<SignedJwt> {
  const iat = Math.floor(Date.now() / 1000);
  const tv = Number.isInteger(user.token_version) && (user.token_version as number) >= 0
    ? (user.token_version as number)
    : 0;
  const token = await new SignJWT({ username: user.username, tv })
    .setProtectedHeader({ alg: JWT_ALG, typ: "JWT" })
    .setSubject(String(user.id))
    .setIssuer(JWT_ISSUER)
    .setIssuedAt(iat)
    .setExpirationTime(iat + ttlSeconds)
    .sign(secretKey());
  return {
    token,
    header: decodeProtectedHeader(token) as SignedJwt["header"],
    payload: decodeJwt(token) as unknown as JwtPayload,
  };
}

export type VerifyResult =
  | { ok: true; payload: JwtPayload; userId: number }
  | { ok: false; reason: "expired" | "invalid" | "missing" };

/**
 * Verify signature, algorithm (HS256 only), issuer, and expiry.
 * Tokens missing exp, iat, or sub are rejected (requiredClaims), so a token
 * without an expiry can never be accepted.
 * Never throws for a bad token; returns a reason instead.
 */
export async function verifyJwt(token: string | undefined | null): Promise<VerifyResult> {
  if (!token) return { ok: false, reason: "missing" };
  try {
    const { payload } = await jwtVerify(token, secretKey(), {
      algorithms: ["HS256"],
      issuer: JWT_ISSUER,
      requiredClaims: ["exp", "iat", "sub"],
    });
    const userId = Number(payload.sub);
    const tv = payload.tv;
    if (
      !Number.isInteger(userId) ||
      userId <= 0 ||
      typeof payload.username !== "string" ||
      typeof payload.exp !== "number" ||
      typeof payload.iat !== "number" ||
      typeof tv !== "number" ||
      !Number.isInteger(tv) ||
      tv < 0
    ) {
      return { ok: false, reason: "invalid" };
    }
    return { ok: true, payload: payload as unknown as JwtPayload, userId };
  } catch (err) {
    if (err instanceof joseErrors.JWTExpired) return { ok: false, reason: "expired" };
    if (err instanceof Error && err.message.startsWith("JWT_SECRET")) throw err;
    return { ok: false, reason: "invalid" };
  }
}

/** Decode WITHOUT verifying — display only (e.g. to show an expired token's claims). */
export function decodeJwtForDisplay(token: string): {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  signature: string;
} | null {
  try {
    return {
      header: decodeProtectedHeader(token) as Record<string, unknown>,
      payload: decodeJwt(token) as Record<string, unknown>,
      signature: token.split(".")[2] ?? "",
    };
  } catch {
    return null;
  }
}
