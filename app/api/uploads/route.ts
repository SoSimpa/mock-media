/**
 * POST /api/uploads — store a local image under uploads/ (gitignored).
 * Form fields: file (required), purpose = "post" | "avatar" (default post).
 */
import { apiError, checkOrigin, json, requireAuth, route } from "@/app/api/_lib/http";
import { MAX_UPLOAD_BYTES, saveImageUpload, type UploadPurpose } from "@/lib/uploads";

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
  if (entry.size > MAX_UPLOAD_BYTES) {
    return apiError(
      "VALIDATION_ERROR",
      "Image must be at most " + MAX_UPLOAD_BYTES / (1024 * 1024) + " MB",
      "file",
    );
  }

  const buffer = Buffer.from(await entry.arrayBuffer());
  const saved = saveImageUpload({
    userId: auth.viewer.id,
    purpose,
    buffer,
    declaredMime: entry.type || null,
  });

  return json(
    {
      media_path: saved.media_path,
      media_mime: saved.media_mime,
      url: saved.url,
      bytes: saved.bytes,
      purpose,
      trace: [
        {
          label: "Local disk upload (" + purpose + ")",
          sql:
            "-- Not SQL: file written under uploads/\n" +
            "-- relative path stored later in posts.media_path or users.avatar_url\n" +
            "-- path = " +
            saved.media_path,
          params: {
            user_id: auth.viewer.id,
            purpose,
            media_mime: saved.media_mime,
            bytes: saved.bytes,
          },
          columns: ["media_path", "media_mime", "url", "bytes"],
          rows: [
            {
              media_path: saved.media_path,
              media_mime: saved.media_mime,
              url: saved.url,
              bytes: saved.bytes,
            },
          ],
          note:
            "Magic-byte sniff validates JPEG/PNG/WebP/GIF. Max " +
            MAX_UPLOAD_BYTES / (1024 * 1024) +
            " MB. Served only via GET /api/media/… (path traversal blocked).",
        },
      ],
    },
    201,
  );
});
