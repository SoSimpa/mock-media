import { repostPost, unrepostPost } from "@/lib/db";
import { checkOrigin, json, notFound, parseId, requireAuth, route } from "@/app/api/_lib/http";

type Ctx = { params: Promise<{ id: string }> };

async function setRepost(req: Request, ctx: Ctx, reposted: boolean) {
  const csrf = checkOrigin(req);
  if (csrf) return csrf;
  const auth = await requireAuth(req);
  if ("error" in auth) return auth.error;
  const id = parseId((await ctx.params).id);
  if (id === null) return notFound();
  return json(reposted ? repostPost(auth.viewer.id, id) : unrepostPost(auth.viewer.id, id));
}

export const PUT = route((req: Request, ctx: Ctx) => setRepost(req, ctx, true));
export const DELETE = route((req: Request, ctx: Ctx) => setRepost(req, ctx, false));
