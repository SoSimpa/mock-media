/**
 * GET /api/insights — engagement metrics (DAU/WAU/MAU, retention, funnel).
 * Auth required (demo: any logged-in user can view platform insights).
 */
import { getInsights } from "@/lib/insights";
import { apiError, json, requireAuth, route, withTrace } from "@/app/api/_lib/http";

export const GET = route(async (req: Request) => {
  const auth = await requireAuth(req);
  if ("error" in auth) return auth.error;

  const url = new URL(req.url);
  const lookbackRaw = url.searchParams.get("lookback_days");
  const weeksRaw = url.searchParams.get("max_weeks");
  let lookbackDays = 28;
  let maxWeeks = 8;
  if (lookbackRaw !== null) {
    if (!/^[1-9]\d{0,2}$/.test(lookbackRaw)) {
      return apiError("VALIDATION_ERROR", "lookback_days must be a positive integer", "lookback_days");
    }
    lookbackDays = Number(lookbackRaw);
  }
  if (weeksRaw !== null) {
    if (!/^[1-9]\d{0,1}$/.test(weeksRaw)) {
      return apiError("VALIDATION_ERROR", "max_weeks must be a positive integer", "max_weeks");
    }
    maxWeeks = Number(weeksRaw);
  }

  const data = getInsights({ lookbackDays, maxWeeks });
  return json(
    withTrace(
      req,
      {
        dau_series: data.dau_series,
        stickiness: data.stickiness,
        retention: data.retention,
        funnel: data.funnel,
        pipeline_health: data.pipeline_health,
      },
      data.trace,
    ),
  );
});
