/**
 * POST /api/analytics/events — batch ingest of client view events.
 * Auth optional (anonymous viewers allowed). viewer_id from cookie only.
 */
import {
  ANALYTICS_RATE,
  ingestViewEvents,
  validateEventBatch,
} from "@/lib/analytics";
import { checkRateLimit, clientKey } from "@/lib/rate-limit";
import {
  apiError,
  checkOrigin,
  getViewer,
  handleError,
  json,
  readJson,
  route,
  withTrace,
  BadRequest,
} from "@/app/api/_lib/http";
import { DbError } from "@/lib/db";

async function parseBody(req: Request): Promise<Record<string, unknown>> {
  const ct = (req.headers.get("content-type") || "").toLowerCase();
  // sendBeacon may send text/plain or omit Content-Type.
  if (ct.includes("application/json") || ct.includes("text/plain") || !ct) {
    const text = await req.text();
    if (!text.trim()) throw new BadRequest("Request body must be valid JSON");
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new BadRequest("Request body must be valid JSON");
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new BadRequest("Request body must be a JSON object");
    }
    return body as Record<string, unknown>;
  }
  return readJson(req);
}

export const POST = route(async (req: Request) => {
  const csrf = checkOrigin(req);
  if (csrf) return csrf;

  const rl = checkRateLimit(clientKey(req, "analytics"), ANALYTICS_RATE.limit, ANALYTICS_RATE.windowMs);
  if (!rl.allowed) {
    return apiError("RATE_LIMITED", `Too many analytics batches. Retry in ${rl.retryAfterSec}s`);
  }

  try {
    const body = await parseBody(req);
    const events = validateEventBatch(body);
    const viewer = await getViewer(req);
    const result = ingestViewEvents(events, viewer?.id ?? null);
    return json(
      withTrace(
        req,
        {
          ok: true,
          accepted: result.accepted,
          duplicates: result.duplicates,
          rejected_missing_post: result.rejected_missing_post,
        },
        [result.trace],
      ),
    );
  } catch (err) {
    if (err instanceof DbError) return apiError(err.code, err.message, err.field);
    return handleError(err);
  }
});
