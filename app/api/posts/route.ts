import { createPost } from "@/lib/db";
import { apiError, checkOrigin, json, readJson, requireAuth, route } from "@/app/api/_lib/http";


export const POST = route(async (req: Request) => {
  const csrf = checkOrigin(req);
  if (csrf) return csrf;
  const auth = await requireAuth(req);
  if ("error" in auth) return auth.error;
  const body = await readJson(req);
  if (typeof body.body !== "string") return apiError("VALIDATION_ERROR", "body must be a string", "body");
  const post = createPost(auth.viewer.id, body.body);
  return json({ post }, 201);
});
