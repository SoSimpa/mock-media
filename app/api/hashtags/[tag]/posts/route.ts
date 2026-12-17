import { decodeFeedCursor, getPostsByHashtag } from "@/lib/db";
import { apiError, getViewer, json, route, withTrace } from "@/app/api/_lib/http";

export const GET = route(async (req: Request, ctx: { params: Promise<{ tag: string }> }) => {
  const { tag } = await ctx.params;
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

  const viewer = await getViewer(req);
  const result = getPostsByHashtag(tag, viewer?.id ?? null, { limit, cursor });
  return json(
    withTrace(req, { tag: tag.replace(/^#/, "").toLowerCase(), posts: result.posts, next_cursor: result.next_cursor }, [
      result.trace,
    ]),
  );
});
