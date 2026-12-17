/**
 * GET /api/analytics/dashboard — author top posts by views / avg dwell.
 */
import { getAuthorDashboard } from "@/lib/analytics";
import { apiError, json, requireAuth, route, withTrace } from "@/app/api/_lib/http";

export const GET = route(async (req: Request) => {
  const auth = await requireAuth(req);
  if ("error" in auth) return auth.error;

  const url = new URL(req.url);
  const limitRaw = url.searchParams.get("limit");
  let limit = 10;
  if (limitRaw !== null) {
    if (!/^[1-9]\d{0,2}$/.test(limitRaw)) {
      return apiError("VALIDATION_ERROR", "limit must be a positive integer", "limit");
    }
    limit = Number(limitRaw);
  }

  const dash = getAuthorDashboard(auth.viewer.id, limit);
  return json(
    withTrace(
      req,
      {
        top_by_views: dash.top_by_views,
        top_by_avg_dwell: dash.top_by_avg_dwell,
      },
      dash.trace,
    ),
  );
});
