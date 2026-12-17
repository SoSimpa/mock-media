import { decodeFeedPageCursor, getFeed, type FeedTab } from "@/lib/db";
import { apiError, getViewer, json, route, withTrace } from "@/app/api/_lib/http";

export const GET = route(async (req: Request) => {
  const q = new URL(req.url).searchParams;

  let limit = 20;
  const limitRaw = q.get("limit");
  if (limitRaw !== null) {
    if (!/^\d{1,4}$/.test(limitRaw) || Number(limitRaw) < 1) {
      return apiError("VALIDATION_ERROR", "limit must be a positive integer", "limit");
    }
    limit = Math.min(50, Number(limitRaw));
  }

  let cursor = null as ReturnType<typeof decodeFeedPageCursor>;
  const cursorRaw = q.get("cursor");
  if (cursorRaw !== null && cursorRaw !== "") {
    cursor = decodeFeedPageCursor(cursorRaw);
    if (!cursor) return apiError("VALIDATION_ERROR", "Invalid cursor", "cursor");
  }

  const tabRaw = (q.get("tab") ?? "").toLowerCase();
  let tab: FeedTab | undefined;
  if (tabRaw === "following" || tabRaw === "for_you") {
    tab = tabRaw;
  } else if (tabRaw !== "") {
    return apiError("VALIDATION_ERROR", "tab must be following or for_you", "tab");
  }

  const viewer = await getViewer(req);
  // Default: logged-in → following; logged-out → for_you
  if (!tab) tab = viewer ? "following" : "for_you";

  const result = getFeed(viewer?.id ?? null, { limit, cursor, tab });
  return json(
    withTrace(req, { posts: result.posts, next_cursor: result.next_cursor, tab: result.tab }, result.trace),
  );
});
