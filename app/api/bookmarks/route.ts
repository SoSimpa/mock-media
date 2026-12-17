import { decodeFeedCursor, getBookmarks } from "@/lib/db";
import { apiError, json, requireAuth, route, withTrace } from "@/app/api/_lib/http";

export const GET = route(async (req: Request) => {
  const auth = await requireAuth(req);
  if ("error" in auth) return auth.error;

  const url = new URL(req.url);
  const limitRaw = url.searchParams.get("limit");
  let limit: number | undefined;
  if (limitRaw !== null) {
    if (!/^[1-9]\d{0,2}$/.test(limitRaw)) {
      return apiError("VALIDATION_ERROR", "limit must be a positive integer", "limit");
    }
    limit = Number(limitRaw);
  }

  const cursorRaw = url.searchParams.get("cursor");
  let cursor = null as ReturnType<typeof decodeFeedCursor>;
  if (cursorRaw) {
    cursor = decodeFeedCursor(cursorRaw);
    if (!cursor) return apiError("VALIDATION_ERROR", "Invalid cursor", "cursor");
  }

  const result = getBookmarks(auth.viewer.id, { limit, cursor });
  return json(
    withTrace(
      req,
      { posts: result.posts, next_cursor: result.next_cursor },
      [result.trace],
    ),
  );
});
