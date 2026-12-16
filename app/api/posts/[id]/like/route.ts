import { likePost, unlikePost } from "@/lib/db";
import { checkOrigin, getViewer, json, notFound, parseId, route, unauthenticated } from "@/app/api/_lib/http";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

async function setLike(req: Request, ctx: Ctx, liked: boolean) {
  const csrf = checkOrigin(req);
  if (csrf) return csrf;
  const viewer = await getViewer(req);
  if (!viewer) return unauthenticated();
  const id = parseId((await ctx.params).id);
  if (id === null) return notFound();
  return json(liked ? likePost(viewer.id, id) : unlikePost(viewer.id, id));
}

export const PUT = route((req: Request, ctx: Ctx) => setLike(req, ctx, true));
export const DELETE = route((req: Request, ctx: Ctx) => setLike(req, ctx, false));
