import {
  generateResetToken,
  hashResetToken,
  isValidEmail,
  RESET_TOKEN_TTL_MS,
} from "@/lib/auth";
import {
  createPasswordResetToken,
  enqueueEmail,
  getUserByEmail,
  getUserByUsername,
} from "@/lib/db";
import { checkRateLimit, clientKey, FORGOT_RATE } from "@/lib/rate-limit";
import {
  apiError,
  checkOrigin,
  json,
  readJson,
  route,
} from "@/app/api/_lib/http";

const GENERIC =
  "If an account matches, a reset link was sent. Check /dev/outbox in local/dev.";

/**
 * POST — request a password reset. Always returns the same message (no enumeration).
 * Body: { email?: string, username?: string } — at least one required.
 */
export const POST = route(async (req: Request) => {
  const csrf = checkOrigin(req);
  if (csrf) return csrf;
  const limited = checkRateLimit(clientKey(req, "forgot-password"), FORGOT_RATE.limit, FORGOT_RATE.windowMs);
  if (!limited.allowed) {
    return apiError(
      "RATE_LIMITED",
      "Too many reset requests. Try again in " + limited.retryAfterSec + " seconds.",
    );
  }

  const body = await readJson(req);
  const emailRaw = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const usernameRaw =
    typeof body.username === "string" ? body.username.trim().toLowerCase() : "";

  if (!emailRaw && !usernameRaw) {
    return apiError("VALIDATION_ERROR", "Provide an email or username");
  }
  if (emailRaw && !isValidEmail(emailRaw)) {
    // Invalid format still gets the generic message (avoid oracle on format+existence).
    return json({ ok: true, message: GENERIC });
  }

  const user = emailRaw ? getUserByEmail(emailRaw) : getUserByUsername(usernameRaw);

  const traces = [];
  if (user) {
    const raw = generateResetToken();
    const token_hash = hashResetToken(raw);
    const expires_at = new Date(Date.now() + RESET_TOKEN_TTL_MS).toISOString();
    const created = createPasswordResetToken(user.id, token_hash, expires_at);
    traces.push(created.trace);
    const origin = new URL(req.url).origin;
    const link = origin + "/reset-password?token=" + encodeURIComponent(raw);
    const queued = enqueueEmail({
      kind: "password_reset",
      to_email: user.email,
      subject: "Mock Media password reset",
      body:
        "Reset your password (link expires in ~30 minutes, single use):\n\n" +
        link +
        "\n\nIf you did not request this, ignore this message.",
      meta: { user_id: user.id, expires_at, reset_path: "/reset-password?token=…" },
    });
    traces.push(queued.trace);
  }

  return json({
    ok: true,
    message: GENERIC,
    ...(traces.length ? { trace: traces } : {}),
  });
});
