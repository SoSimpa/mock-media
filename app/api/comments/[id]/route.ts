import { deleteComment, updateComment } from "@/lib/db";
import {
  apiError,
  checkOrigin,
  json,
  notFound,
  parseId,
  readJson,
  requireAuth,
  route,
} from "@/app/api/_lib/http";


type Ctx = { params: Promise<{ id: string }> };

/** PATCH — author-only comment edit. Sets edited_at. */
export const PATCH = route(async (req: Request, ctx: Ctx) => {
  const csrf = checkOrigin(req);
  if (csrf) return csrf;
  const auth = await requireAuth(req);
  if ("error" in auth) return auth.error;
  const id = parseId((await ctx.params).id);
  if (id === null) return notFound();
  const body = await readJson(req);
  if (typeof body.body !== "string") return apiError("VALIDATION_ERROR", "body must be a string", "body");
  const result = updateComment(id, auth.viewer.id, body.body);
  if (result.status === "not_found") return notFound();
  if (result.status === "forbidden") return apiError("FORBIDDEN", "Only the author can edit this comment");
  return json({ comment: result.comment, trace: result.trace });
});

/** DELETE — author-only. Nested replies cascade. */
export const DELETE = route(async (req: Request, ctx: Ctx) => {
  const csrf = checkOrigin(req);
  if (csrf) return csrf;
  const auth = await requireAuth(req);
  if ("error" in auth) return auth.error;
  const id = parseId((await ctx.params).id);
  if (id === null) return notFound();
  const result = deleteComment(id, auth.viewer.id);
  if (result.status === "not_found") return notFound();
  if (result.status === "forbidden") return apiError("FORBIDDEN", "Only the author can delete this comment");
  return json({ ok: true, post_id: result.post_id, trace: result.trace });
});
