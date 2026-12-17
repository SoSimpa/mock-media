import { getTrendingHashtags } from "@/lib/db";
import { apiError, json, route, withTrace } from "@/app/api/_lib/http";

export const GET = route(async (req: Request) => {
  const q = new URL(req.url).searchParams;
  let limit = 10;
  const limitRaw = q.get("limit");
  if (limitRaw !== null) {
    if (!/^\d{1,4}$/.test(limitRaw) || Number(limitRaw) < 1) {
      return apiError("VALIDATION_ERROR", "limit must be a positive integer", "limit");
    }
    limit = Math.min(50, Number(limitRaw));
  }
  const result = getTrendingHashtags(limit);
  return json(withTrace(req, { hashtags: result.hashtags }, [result.trace]));
});
