import { getProfile, getUserPosts } from "@/lib/db";
import { getViewer, json, notFound, route, withTrace } from "@/app/api/_lib/http";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ username: string }> };

export const GET = route(async (req: Request, ctx: Ctx) => {
  const username = decodeURIComponent((await ctx.params).username);
  const viewer = await getViewer(req);
  if (!getProfile(username, null).profile) return notFound();
  const { posts, trace } = getUserPosts(username, viewer?.id ?? null);
  return json(withTrace(req, { posts }, [trace]));
});
