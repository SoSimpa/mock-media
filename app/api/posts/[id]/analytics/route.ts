/**
 * GET /api/posts/:id/analytics — author-only lifetime + daily rollups.
 */
import { getPostAnalyticsForAuthor } from "@/lib/analytics";
import {
  apiError,
  json,
  notFound,
  parseId,
  requireAuth,
  route,
  withTrace,
} from "@/app/api/_lib/http";

type Ctx = { params: Promise<{ id: string }> };

export const GET = route(async (req: Request, ctx: Ctx) => {
  const auth = await requireAuth(req);
  if ("error" in auth) return auth.error;
  const id = parseId((await ctx.params).id);
  if (id === null) return notFound();

  const result = getPostAnalyticsForAuthor(id, auth.viewer.id);
  if (result.status === "not_found") return notFound();
  if (result.status === "forbidden") {
    return apiError("FORBIDDEN", "Only the author can view analytics for this post");
  }

  return json(
    withTrace(
      req,
      {
        post_id: id,
        lifetime: result.lifetime,
        days: result.days,
      },
      result.trace,
    ),
  );
});
