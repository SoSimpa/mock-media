/**
 * app/api/_lib/http.ts — shared helpers for the API route handlers.
 * Owner: Database Manager. The "_" prefix keeps this folder out of routing.
 */
import { NextResponse } from "next/server";
import {
  AUTH_COOKIE,
  AUTH_COOKIE_OPTIONS,
  decodeJwtForDisplay,
  verifyJwt,
} from "@/lib/auth";
import { getUserById, getUserTokenVersion, DbError, type PublicUser, type QueryTrace } from "@/lib/db";
import { UploadError } from "@/lib/uploads";


export type ErrorCode =
  | "VALIDATION_ERROR"
  | "INVALID_CREDENTIALS"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "INTERNAL";

const STATUS: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 400,
  INVALID_CREDENTIALS: 401,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  INTERNAL: 500,
};

export function json(data: unknown, status = 200): NextResponse {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export function apiError(code: ErrorCode, message: string, field?: string): NextResponse {
  return json({ error: { code, message, ...(field ? { field } : {}) } }, STATUS[code]);
}

export const notFound = () => apiError("NOT_FOUND", "Not found");
export const unauthenticated = () => apiError("UNAUTHENTICATED", "Authentication required");
export const sessionExpired = () =>
  apiError("UNAUTHENTICATED", "Your session has expired. Please log in again.");

/** Convert thrown errors (DbError, bad JSON) into the contract's error shape. */
export function handleError(err: unknown): NextResponse {
  if (err instanceof DbError) return apiError(err.code, err.message, err.field);
  if (err instanceof BadRequest) return apiError("VALIDATION_ERROR", err.message, err.field);
  if (err instanceof UploadError) return apiError("VALIDATION_ERROR", err.message, err.field);
  console.error("[api]", err);
  return apiError("INTERNAL", "Internal server error");
}

export class BadRequest extends Error {
  field?: string;
  constructor(message: string, field?: string) {
    super(message);
    this.field = field;
  }
}

/** Parse a JSON object body. */
export async function readJson(req: Request): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new BadRequest("Request body must be valid JSON");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new BadRequest("Request body must be a JSON object");
  }
  return body as Record<string, unknown>;
}

export function requireString(body: Record<string, unknown>, field: string): string {
  const v = body[field];
  if (typeof v !== "string") throw new BadRequest(field + " must be a string", field);
  return v;
}

/** Positive integer route param, or null. */
export function parseId(raw: string): number | null {
  if (!/^[1-9]\d{0,15}$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : null;
}

/**
 * Basic CSRF defense for mutations: if the browser sent an Origin header, it must
 * match the request host. (SameSite=Lax already blocks most cross-site requests.)
 */
export function checkOrigin(req: Request): NextResponse | null {
  const origin = req.headers.get("origin");
  if (!origin) return null;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try {
    if (new URL(origin).host === host) return null;
  } catch {
    /* fall through */
  }
  return apiError("FORBIDDEN", "Cross-origin request rejected");
}

export interface Viewer {
  id: number;
  user: PublicUser;
}

function toPublic(u: NonNullable<ReturnType<typeof getUserById>>): PublicUser {
  return {
    id: u.id,
    username: u.username,
    display_name: u.display_name,
    bio: u.bio,
    avatar_url: u.avatar_url,
    created_at: u.created_at,
  };
}

export { toPublic };

function cookieFrom(req: Request): string | undefined {
  const header = req.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === AUTH_COOKIE) {
      const value = rest.join("=");
      // A malformed percent-escape must not crash the request (BUG-010): treat it as logged out.
      try {
        return decodeURIComponent(value);
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

export function readToken(req: Request): string | undefined {
  return cookieFrom(req);
}

/**
 * Resolve the logged-in user from the ms_token cookie.
 * Returns null when there is no valid token or the user no longer exists.
 */
export async function getViewer(req: Request): Promise<Viewer | null> {
  const result = await verifyJwt(cookieFrom(req));
  if (!result.ok) return null;
  const user = getUserById(result.userId);
  if (!user) return null;
  // Password change/reset bumps token_version; stale tv ⇒ treat as logged out.
  if (result.payload.tv !== getUserTokenVersion(result.userId)) return null;
  return { id: user.id, user: toPublic(user) };
}

/**
 * Require a logged-in viewer for write routes. Distinguishes an expired JWT so
 * the UI can show "Please log in again" instead of a generic auth error.
 */
export async function requireAuth(
  req: Request,
): Promise<{ viewer: Viewer } | { error: NextResponse }> {
  const result = await verifyJwt(cookieFrom(req));
  if (!result.ok) {
    if (result.reason === "expired") return { error: sessionExpired() };
    return { error: unauthenticated() };
  }
  const user = getUserById(result.userId);
  if (!user) return { error: unauthenticated() };
  if (result.payload.tv !== getUserTokenVersion(result.userId)) {
    return { error: sessionExpired() };
  }
  return { viewer: { id: user.id, user: toPublic(user) } };
}

export function setAuthCookie(res: NextResponse, token: string) {
  res.cookies.set(AUTH_COOKIE, token, AUTH_COOKIE_OPTIONS);
}

export function clearAuthCookie(res: NextResponse) {
  res.cookies.set(AUTH_COOKIE, "", { ...AUTH_COOKIE_OPTIONS, maxAge: 0 });
}

/** JWT details for the Under the Hood panel (decoded, never the secret). */
export function jwtDetails(token: string) {
  const d = decodeJwtForDisplay(token);
  return d ? { header: d.header, payload: d.payload } : null;
}

export function wantsTrace(req: Request): boolean {
  return new URL(req.url).searchParams.get("trace") === "1";
}

/** Attach trace only when ?trace=1, per db/API.md. */
export function withTrace<T extends Record<string, unknown>>(req: Request, body: T, traces: QueryTrace[]) {
  return wantsTrace(req) ? { ...body, trace: traces } : body;
}

/** Wrap a handler so unexpected errors become JSON 500s. */
export function route<A extends unknown[]>(fn: (...args: A) => Promise<NextResponse> | NextResponse) {
  return async (...args: A): Promise<NextResponse> => {
    try {
      return await fn(...args);
    } catch (err) {
      return handleError(err);
    }
  };
}
