import { isValidEmail } from "@/lib/auth";
import { enqueueEmail, getUserByEmail } from "@/lib/db";
import { checkRateLimit, clientKey, FORGOT_RATE } from "@/lib/rate-limit";
import {
  apiError,
  checkOrigin,
  json,
  readJson,
  requireString,
  route,
} from "@/app/api/_lib/http";

const GENERIC =
  "If an account matches that email, the username was sent. Check /dev/outbox in local/dev.";

/** POST — { email }. Always same message; outbox contains the username when found. */
export const POST = route(async (req: Request) => {
  const csrf = checkOrigin(req);
  if (csrf) return csrf;
  const limited = checkRateLimit(clientKey(req, "forgot-username"), FORGOT_RATE.limit, FORGOT_RATE.windowMs);
  if (!limited.allowed) {
    return apiError(
      "RATE_LIMITED",
      "Too many requests. Try again in " + limited.retryAfterSec + " seconds.",
    );
  }

  const body = await readJson(req);
  const email = requireString(body, "email").trim().toLowerCase();
  if (!isValidEmail(email)) {
    return json({ ok: true, message: GENERIC });
  }

  const user = getUserByEmail(email);
  const traces = [];
  if (user) {
    const queued = enqueueEmail({
      kind: "forgot_username",
      to_email: user.email,
      subject: "Your Mock Media username",
      body:
        "You asked for a username reminder.\n\nUsername: " +
        user.username +
        "\n\nIf you did not request this, ignore this message.",
      meta: { user_id: user.id, username: user.username },
    });
    traces.push(queued.trace);
  }

  return json({
    ok: true,
    message: GENERIC,
    ...(traces.length ? { trace: traces } : {}),
  });
});
