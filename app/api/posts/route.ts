import { createPost } from "@/lib/db";
import type { MediaInsertInput } from "@/lib/media";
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

  let media: MediaInsertInput[] | null = null;
  if (body.media !== undefined && body.media !== null) {
    if (!Array.isArray(body.media)) {
      return apiError("VALIDATION_ERROR", "media must be an array", "media");
    }
    if (body.media.length > 8) {
      return apiError("VALIDATION_ERROR", "At most 8 media items per post", "media");
    }
    media = [];
    for (let i = 0; i < body.media.length; i++) {
      const m = body.media[i];
      if (!m || typeof m !== "object") {
        return apiError("VALIDATION_ERROR", "media items must be objects", "media");
      }
      if (typeof m.path !== "string" || typeof m.mime !== "string") {
        return apiError("VALIDATION_ERROR", "media.path and media.mime are required", "media");
      }
      const kind =
        m.kind === "video" || String(m.mime).startsWith("video/") ? "video" : "image";
      media.push({
        kind,
        path: m.path,
        mime: m.mime,
        position: typeof m.position === "number" ? m.position : i,
        bytes: typeof m.bytes === "number" ? m.bytes : null,
        duration_ms: typeof m.duration_ms === "number" ? m.duration_ms : null,
        poster_path: typeof m.poster_path === "string" ? m.poster_path : null,
      });
    }
  }

  const post = createPost(auth.viewer.id, body.body, { media_path, media_mime, quote_of_post_id, media });
  return json({ post }, 201);
});
