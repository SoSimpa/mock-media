import { getProfile } from "@/lib/db";
import { getViewer, json, notFound, route, withTrace } from "@/app/api/_lib/http";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ username: string }> };

export const GET = route(async (req: Request, ctx: Ctx) => {
  const { username } = await ctx.params;
  const viewer = await getViewer(req);
  const { profile, trace } = getProfile(decodeURIComponent(username), viewer?.id ?? null);
  if (!profile) return notFound();
  return json(withTrace(req, { profile }, [trace]));
});
