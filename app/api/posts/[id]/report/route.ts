import { reportPost } from "@/lib/db";
import {
  checkOrigin,
  json,
  notFound,
  parseId,
  readJson,
  requireAuth,
  requireString,
  route,
} from "@/app/api/_lib/http";

type Ctx = { params: Promise<{ id: string }> };

export const POST = route(async (req: Request, ctx: Ctx) => {
  const csrf = checkOrigin(req);
  if (csrf) return csrf;
  const auth = await requireAuth(req);
  if ("error" in auth) return auth.error;
  const id = parseId((await ctx.params).id);
  if (id === null) return notFound();
  const body = await readJson(req);
  const reason = requireString(body, "reason");
  return json(reportPost(auth.viewer.id, id, reason), 201);
});
