import { deletePost, getPost } from "@/lib/db";
import {
  apiError,
  checkOrigin,
  getViewer,
  json,
  notFound,
  parseId,
  requireAuth,
  route,
  withTrace,
} from "@/app/api/_lib/http";


type Ctx = { params: Promise<{ id: string }> };

export const GET = route(async (req: Request, ctx: Ctx) => {
  const id = parseId((await ctx.params).id);
  if (id === null) return notFound();
  const viewer = await getViewer(req);
  const { post, trace } = getPost(id, viewer?.id ?? null);
  if (!post) return notFound();
  return json(withTrace(req, { post }, [trace]));
});

export const DELETE = route(async (req: Request, ctx: Ctx) => {
  const csrf = checkOrigin(req);
  if (csrf) return csrf;
  const auth = await requireAuth(req);
  if ("error" in auth) return auth.error;
  const id = parseId((await ctx.params).id);
  if (id === null) return notFound();
  const result = deletePost(id, auth.viewer.id);
  if (result.status === "not_found") return notFound();
  if (result.status === "forbidden") return apiError("FORBIDDEN", "Only the author can delete this post");
  return json({ ok: true, trace: result.trace });
});
