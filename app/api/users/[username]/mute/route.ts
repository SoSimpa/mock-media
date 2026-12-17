import { muteUser, unmuteUser } from "@/lib/db";
import { checkOrigin, json, notFound, requireAuth, route } from "@/app/api/_lib/http";

type Ctx = { params: Promise<{ username: string }> };

async function setMute(req: Request, ctx: Ctx, muted: boolean) {
  const csrf = checkOrigin(req);
  if (csrf) return csrf;
  const auth = await requireAuth(req);
  if ("error" in auth) return auth.error;
  const username = (await ctx.params).username;
  if (!/^[A-Za-z0-9_]{1,30}$/.test(username)) return notFound();
  return json(muted ? muteUser(auth.viewer.id, username) : unmuteUser(auth.viewer.id, username));
}

export const PUT = route((req: Request, ctx: Ctx) => setMute(req, ctx, true));
export const DELETE = route((req: Request, ctx: Ctx) => setMute(req, ctx, false));
