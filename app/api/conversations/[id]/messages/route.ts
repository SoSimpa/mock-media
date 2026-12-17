import { decodeFeedCursor, getMessages, sendMessage } from "@/lib/db";
import {
  apiError,
  checkOrigin,
  json,
  parseId,
  readJson,
  requireAuth,
  requireString,
  route,
  withTrace,
} from "@/app/api/_lib/http";

type Ctx = { params: Promise<{ id: string }> };

export const GET = route(async (req: Request, ctx: Ctx) => {
  const auth = await requireAuth(req);
  if ("error" in auth) return auth.error;
  const id = parseId((await ctx.params).id);
  if (id === null) return apiError("NOT_FOUND", "Not found");

  const q = new URL(req.url).searchParams;
  let limit = 50;
  const limitRaw = q.get("limit");
  if (limitRaw !== null) {
    if (!/^\d{1,4}$/.test(limitRaw) || Number(limitRaw) < 1) {
      return apiError("VALIDATION_ERROR", "limit must be a positive integer", "limit");
    }
    limit = Math.min(50, Number(limitRaw));
  }

  let cursor = null;
  const cursorRaw = q.get("cursor");
  if (cursorRaw !== null && cursorRaw !== "") {
    cursor = decodeFeedCursor(cursorRaw);
    if (!cursor) return apiError("VALIDATION_ERROR", "Invalid cursor", "cursor");
  }

  const mark_read = q.get("mark_read") !== "0";
  const result = getMessages(auth.viewer.id, id, { limit, cursor, mark_read });
  return json(
    withTrace(
      req,
      {
        messages: result.messages,
        next_cursor: result.next_cursor,
        marked_read: result.marked_read,
      },
      result.trace,
    ),
  );
});

export const POST = route(async (req: Request, ctx: Ctx) => {
  const csrf = checkOrigin(req);
  if (csrf) return csrf;
  const auth = await requireAuth(req);
  if ("error" in auth) return auth.error;
  const id = parseId((await ctx.params).id);
  if (id === null) return apiError("NOT_FOUND", "Not found");
  const body = await readJson(req);
  const text = requireString(body, "body");
  const result = sendMessage(auth.viewer.id, id, text);
  return json({ message: result.message, trace: result.trace }, 201);
});
