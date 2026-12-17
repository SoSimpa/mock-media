import { decodeFeedCursor, getNotifications } from "@/lib/db";
import { apiError, json, requireAuth, route, withTrace } from "@/app/api/_lib/http";

export const GET = route(async (req: Request) => {
  const auth = await requireAuth(req);
  if ("error" in auth) return auth.error;

  const q = new URL(req.url).searchParams;
  let limit = 20;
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

  const result = getNotifications(auth.viewer.id, { limit, cursor });
  return json(
    withTrace(
      req,
      {
        notifications: result.notifications,
        next_cursor: result.next_cursor,
        unread_count: result.unread_count,
      },
      [result.trace],
    ),
  );
});
