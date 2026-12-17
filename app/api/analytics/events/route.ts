/**
 * POST /api/analytics/events — batch ingest of client view events (contract v1).
 * Auth optional (anonymous viewers allowed). viewer_id from cookie only.
 * Soft-rejects invalid events to analytics_event_dead_letters.
 */
import {
  ANALYTICS_RATE,
  EVENTS_SCHEMA_VERSION,
  ingestViewEvents,
  validateEventBatch,
  writeEventDeadLetters,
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
    let batch;
    try {
      batch = validateEventBatch(body);
    } catch (err) {
      // Batch-level contract failure — dead-letter a poison pill for the payload.
      if (err instanceof DbError && err.code === "VALIDATION_ERROR") {
        writeEventDeadLetters(
          [{ reason: err.message, index: null, event: body }],
          {
            schema_version:
              typeof body.schema_version === "number" ? body.schema_version : null,
            batch_id: null,
          },
        );
      }
      throw err;
    }

    if (batch.rejects.length > 0) {
      writeEventDeadLetters(batch.rejects, {
        schema_version: batch.schema_version,
        batch_id: batch.batch_id,
      });
    }

    // All events rejected → still 200 with zeros (teaching: soft contract path).
    const viewer = await getViewer(req);
    const result =
      batch.events.length > 0
        ? ingestViewEvents(batch.events, viewer?.id ?? null)
        : {
            accepted: 0,
            duplicates: 0,
            rejected_missing_post: 0,
            trace: {
              label: "Ingest view_events",
              sql: "(no valid events)",
              params: { rejected_contract: batch.rejects.length },
              columns: ["accepted", "duplicates", "rejected_missing_post", "rejected_contract"],
              rows: [
                {
                  accepted: 0,
                  duplicates: 0,
                  rejected_missing_post: 0,
                  rejected_contract: batch.rejects.length,
                },
              ],
              note: "All events failed the schema_version=1 contract and were dead-lettered.",
            },
          };

    return json(
      withTrace(
        req,
        {
          ok: true,
          schema_version: batch.schema_version,
          contract_version: EVENTS_SCHEMA_VERSION,
          batch_id: batch.batch_id,
          accepted: result.accepted,
          duplicates: result.duplicates,
          rejected_missing_post: result.rejected_missing_post,
          rejected_contract: batch.rejects.length,
        },
        [result.trace],
      ),
    );
  } catch (err) {
    if (err instanceof DbError) return apiError(err.code, err.message, err.field);
    return handleError(err);
  }
});
