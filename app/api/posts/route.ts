import { createPost } from "@/lib/db";
import { apiError, checkOrigin, json, readJson, requireAuth, route } from "@/app/api/_lib/http";

export const POST = route(async (req: Request) => {
  const csrf = checkOrigin(req);
  if (csrf) return csrf;
  const auth = await requireAuth(req);
  if ("error" in auth) return auth.error;
  const body = await readJson(req);
  if (typeof body.body !== "string") return apiError("VALIDATION_ERROR", "body must be a string", "body");

  let quote_of_post_id: number | null = null;
  if (body.quote_of_post_id !== undefined && body.quote_of_post_id !== null) {
    if (typeof body.quote_of_post_id !== "number" || !Number.isSafeInteger(body.quote_of_post_id) || body.quote_of_post_id < 1) {
      return apiError("VALIDATION_ERROR", "quote_of_post_id must be a positive integer", "quote_of_post_id");
    }
    quote_of_post_id = body.quote_of_post_id;
  }

  let media_path: string | null = null;
  let media_mime: string | null = null;
  if (body.media_path !== undefined && body.media_path !== null && body.media_path !== "") {
    if (typeof body.media_path !== "string") {
      return apiError("VALIDATION_ERROR", "media_path must be a string", "media_path");
    }
    if (typeof body.media_mime !== "string") {
      return apiError("VALIDATION_ERROR", "media_mime is required with media_path", "media_mime");
    }
    media_path = body.media_path;
    media_mime = body.media_mime;
  }

  const post = createPost(auth.viewer.id, body.body, { media_path, media_mime, quote_of_post_id });
  return json({ post }, 201);
});
