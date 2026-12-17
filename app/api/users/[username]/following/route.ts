import { getFollowing } from "@/lib/db";
import { getViewer, json, notFound, route, withTrace } from "@/app/api/_lib/http";


type Ctx = { params: Promise<{ username: string }> };

export const GET = route(async (req: Request, ctx: Ctx) => {
  const username = (await ctx.params).username;
  const viewer = await getViewer(req);
  const result = getFollowing(username, viewer?.id ?? null);
  if (result === null) return notFound();
  return json(withTrace(req, { users: result.users }, [result.trace]));
});
