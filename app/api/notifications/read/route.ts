import { markNotificationsRead } from "@/lib/db";
import { BadRequest, checkOrigin, json, requireAuth, route } from "@/app/api/_lib/http";

export const POST = route(async (req: Request) => {
  const originBlock = checkOrigin(req);
  if (originBlock) return originBlock;

  const auth = await requireAuth(req);
  if ("error" in auth) return auth.error;

  let ids: number[] | null = null;
  const text = await req.text();
  if (text.trim()) {
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new BadRequest("Request body must be valid JSON");
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new BadRequest("Request body must be a JSON object");
    }
    const record = body as Record<string, unknown>;
    if (record.ids !== undefined) {
      if (!Array.isArray(record.ids) || !record.ids.every((n) => typeof n === "number" && Number.isInteger(n))) {
        throw new BadRequest("ids must be an array of integers", "ids");
      }
      ids = record.ids as number[];
    }
  }

  const result = markNotificationsRead(auth.viewer.id, ids);
  return json({ ok: true, marked: result.marked, unread_count: result.unread_count, trace: result.trace });
});
