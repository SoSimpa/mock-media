import { createComment, getComments, postExists } from "@/lib/db";
import {
  apiError,
  checkOrigin,
  getViewer,
  json,
  notFound,
  parseId,
  readJson,
  route,
  unauthenticated,
  withTrace,
} from "@/app/api/_lib/http";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export const GET = route(async (req: Request, ctx: Ctx) => {
  const id = parseId((await ctx.params).id);
  if (id === null || !postExists(id)) return notFound();
  const { comments, trace } = getComments(id);
  return json(withTrace(req, { comments }, [trace]));
});

export const POST = route(async (req: Request, ctx: Ctx) => {
  const csrf = checkOrigin(req);
  if (csrf) return csrf;
  const viewer = await getViewer(req);
  if (!viewer) return unauthenticated();
  const id = parseId((await ctx.params).id);
  if (id === null) return notFound();
  const body = await readJson(req);
  if (typeof body.body !== "string") return apiError("VALIDATION_ERROR", "body must be a string", "body");

  let parent: number | null = null;
  const p = body.parent_comment_id;
  if (p !== undefined && p !== null) {
    if (typeof p !== "number" || !Number.isSafeInteger(p) || p <= 0) {
      return apiError("VALIDATION_ERROR", "parent_comment_id must be a positive integer", "parent_comment_id");
    }
    parent = p;
  }
  const comment = createComment(id, viewer.id, body.body, parent);
  return json({ comment }, 201);
});
