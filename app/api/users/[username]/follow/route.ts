import { followUser, unfollowUser } from "@/lib/db";
import { checkOrigin, getViewer, json, notFound, route, unauthenticated } from "@/app/api/_lib/http";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ username: string }> };

async function setFollow(req: Request, ctx: Ctx, following: boolean) {
  const csrf = checkOrigin(req);
  if (csrf) return csrf;
  const viewer = await getViewer(req);
  if (!viewer) return unauthenticated();
  const username = decodeURIComponent((await ctx.params).username);
  if (!/^[A-Za-z0-9_]{1,30}$/.test(username)) return notFound();
  return json(following ? followUser(viewer.id, username) : unfollowUser(viewer.id, username));
}

export const PUT = route((req: Request, ctx: Ctx) => setFollow(req, ctx, true));
export const DELETE = route((req: Request, ctx: Ctx) => setFollow(req, ctx, false));
