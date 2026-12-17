import { blockUser, unblockUser } from "@/lib/db";
import { checkOrigin, json, notFound, requireAuth, route } from "@/app/api/_lib/http";

type Ctx = { params: Promise<{ username: string }> };

async function setBlock(req: Request, ctx: Ctx, blocked: boolean) {
  const csrf = checkOrigin(req);
  if (csrf) return csrf;
  const auth = await requireAuth(req);
  if ("error" in auth) return auth.error;
  const username = (await ctx.params).username;
  if (!/^[A-Za-z0-9_]{1,30}$/.test(username)) return notFound();
  return json(blocked ? blockUser(auth.viewer.id, username) : unblockUser(auth.viewer.id, username));
}

export const PUT = route((req: Request, ctx: Ctx) => setBlock(req, ctx, true));
export const DELETE = route((req: Request, ctx: Ctx) => setBlock(req, ctx, false));
