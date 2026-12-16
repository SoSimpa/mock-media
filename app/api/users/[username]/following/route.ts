import { getFollowing } from "@/lib/db";
import { getViewer, json, notFound, route } from "@/app/api/_lib/http";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ username: string }> };

export const GET = route(async (req: Request, ctx: Ctx) => {
  const username = decodeURIComponent((await ctx.params).username);
  const viewer = await getViewer(req);
  const users = getFollowing(username, viewer?.id ?? null);
  if (users === null) return notFound();
  return json({ users });
});
