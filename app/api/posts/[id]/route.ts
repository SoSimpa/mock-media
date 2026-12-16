import { deletePost, getPost } from "@/lib/db";
import {
  apiError,
  checkOrigin,
  getViewer,
  json,
  notFound,
  parseId,
  route,
  unauthenticated,
  withTrace,
} from "@/app/api/_lib/http";

export const runtime = "nodejs";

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
  const viewer = await getViewer(req);
  if (!viewer) return unauthenticated();
  const id = parseId((await ctx.params).id);
  if (id === null) return notFound();
  const result = deletePost(id, viewer.id);
  if (result === "not_found") return notFound();
  if (result === "forbidden") return apiError("FORBIDDEN", "Only the author can delete this post");
  return json({ ok: true });
});
