import { bookmarkPost, unbookmarkPost } from "@/lib/db";
import { checkOrigin, json, notFound, parseId, requireAuth, route } from "@/app/api/_lib/http";

type Ctx = { params: Promise<{ id: string }> };

async function setBookmark(req: Request, ctx: Ctx, bookmarked: boolean) {
  const csrf = checkOrigin(req);
  if (csrf) return csrf;
  const auth = await requireAuth(req);
  if ("error" in auth) return auth.error;
  const id = parseId((await ctx.params).id);
  if (id === null) return notFound();
  return json(bookmarked ? bookmarkPost(auth.viewer.id, id) : unbookmarkPost(auth.viewer.id, id));
}

export const PUT = route((req: Request, ctx: Ctx) => setBookmark(req, ctx, true));
export const DELETE = route((req: Request, ctx: Ctx) => setBookmark(req, ctx, false));
