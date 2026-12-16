import { createPost } from "@/lib/db";
import { apiError, checkOrigin, getViewer, json, readJson, route, unauthenticated } from "@/app/api/_lib/http";

export const runtime = "nodejs";

export const POST = route(async (req: Request) => {
  const csrf = checkOrigin(req);
  if (csrf) return csrf;
  const viewer = await getViewer(req);
  if (!viewer) return unauthenticated();
  const body = await readJson(req);
  if (typeof body.body !== "string") return apiError("VALIDATION_ERROR", "body must be a string", "body");
  const post = createPost(viewer.id, body.body);
  return json({ post }, 201);
});
