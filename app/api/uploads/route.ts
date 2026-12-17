/**
 * POST /api/uploads — store a local image or video under uploads/ (gitignored).
 * Form fields: file (required), purpose = "post" | "avatar" (default post),
 * optional poster (image) for video uploads.
 */
import { apiError, checkOrigin, json, requireAuth, route } from "@/app/api/_lib/http";
import {
  MAX_UPLOAD_BYTES,
  MAX_VIDEO_BYTES,
  saveImageUpload,
  savePostMediaUpload,
  UploadError,
  type UploadPurpose,
} from "@/lib/uploads";

export const POST = route(async (req: Request) => {
  const csrf = checkOrigin(req);
  if (csrf) return csrf;
  const auth = await requireAuth(req);
  if ("error" in auth) return auth.error;

  const contentType = req.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    return apiError("VALIDATION_ERROR", "Expected multipart/form-data with a file field", "file");
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return apiError("VALIDATION_ERROR", "Could not parse multipart body", "file");
  }

  const purposeRaw = String(form.get("purpose") ?? "post").toLowerCase();
  if (purposeRaw !== "post" && purposeRaw !== "avatar") {
    return apiError("VALIDATION_ERROR", 'purpose must be "post" or "avatar"', "purpose");
  }
  const purpose = purposeRaw as UploadPurpose;

  const entry = form.get("file");
  if (!(entry instanceof File)) {
    return apiError("VALIDATION_ERROR", "file is required", "file");
  }

  const maxBytes = purpose === "avatar" ? MAX_UPLOAD_BYTES : MAX_VIDEO_BYTES;
  if (entry.size > maxBytes) {
    return apiError(
      "VALIDATION_ERROR",
      purpose === "avatar"
        ? "Image must be at most " + MAX_UPLOAD_BYTES / (1024 * 1024) + " MB"
        : "File must be at most " + MAX_VIDEO_BYTES / (1024 * 1024) + " MB",
      "file",
    );
  }

  const buffer = Buffer.from(await entry.arrayBuffer());
  const posterEntry = form.get("poster");
  let posterBuffer: Buffer | null = null;
  let posterDeclaredMime: string | null = null;
  if (posterEntry instanceof File && posterEntry.size > 0) {
    if (posterEntry.size > MAX_UPLOAD_BYTES) {
      return apiError(
        "VALIDATION_ERROR",
        "Poster must be at most " + MAX_UPLOAD_BYTES / (1024 * 1024) + " MB",
        "poster",
      );
    }
    posterBuffer = Buffer.from(await posterEntry.arrayBuffer());
    posterDeclaredMime = posterEntry.type || null;
  }

  let saved: Awaited<ReturnType<typeof savePostMediaUpload>> | ReturnType<typeof saveImageUpload> & {
    poster_path?: string | null;
    poster_url?: string | null;
    duration_ms?: number | null;
    kind?: "image" | "video";
  };
  try {
    if (purpose === "avatar") {
      saved = {
        ...saveImageUpload({
          userId: auth.viewer.id,
          purpose,
          buffer,
          declaredMime: entry.type || null,
        }),
        poster_path: null,
        poster_url: null,
      };
    } else {
      saved = savePostMediaUpload({
        userId: auth.viewer.id,
        buffer,
        declaredMime: entry.type || null,
        posterBuffer,
        posterDeclaredMime,
      });
    }
  } catch (err) {
    if (err instanceof UploadError) {
      return apiError("VALIDATION_ERROR", err.message, err.field ?? "file");
    }
    throw err;
  }

  const kind = "kind" in saved && saved.kind ? saved.kind : "image";
  const duration_ms = "duration_ms" in saved ? (saved.duration_ms ?? null) : null;
  const poster_path = "poster_path" in saved ? (saved.poster_path ?? null) : null;
  const poster_url = "poster_url" in saved ? (saved.poster_url ?? null) : null;

  return json(
    {
      media_path: saved.media_path,
      media_mime: saved.media_mime,
      url: saved.url,
      bytes: saved.bytes,
      kind,
      duration_ms,
      poster_path,
      poster_url,
      purpose,
      trace: [
        {
          label: "Local disk upload (" + purpose + ", " + kind + ")",
          sql:
            "-- Not SQL: file written under uploads/\n" +
            "-- relative path stored later in posts.media_path / media.path\n" +
            "-- path = " +
            saved.media_path +
            (poster_path ? "\n-- poster_path = " + poster_path : ""),
          params: {
            user_id: auth.viewer.id,
            purpose,
            media_mime: saved.media_mime,
            bytes: saved.bytes,
            kind,
            duration_ms,
            poster_path,
          },
          columns: ["media_path", "media_mime", "url", "bytes", "kind", "duration_ms", "poster_path"],
          rows: [
            {
              media_path: saved.media_path,
              media_mime: saved.media_mime,
              url: saved.url,
              bytes: saved.bytes,
              kind,
              duration_ms,
              poster_path,
            },
          ],
          note:
            kind === "video"
              ? "Magic-byte sniff validates MP4 (ftyp) / WebM (EBML). Max 50 MB; MP4 duration ≤ 3 min when mvhd is present. Optional poster image. No ffmpeg."
              : "Magic-byte sniff validates JPEG/PNG/WebP/GIF. Max " +
                MAX_UPLOAD_BYTES / (1024 * 1024) +
                " MB. Served only via GET /api/media/… (path traversal blocked).",
        },
      ],
    },
    201,
  );
});
