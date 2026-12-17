/**
 * lib/uploads.ts — local-disk image storage for posts and avatars.
 * Owner: Database Manager. SERVER ONLY (filesystem).
 *
 * Files live under uploads/ (gitignored). DB stores a relative path
 * (posts.media_path) or a site-relative URL (users.avatar_url → /api/media/…).
 * Serving goes through GET /api/media/[...path] with path traversal guards.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

/** Thrown for type/size/path validation failures (mapped to 400 by API routes). */
export class UploadError extends Error {
  field?: string;
  constructor(message: string, field?: string) {
    super(message);
    this.field = field;
  }
}

/** Resolved on each call so tests can set UPLOADS_PATH before writing. */
export function getUploadsRoot(): string {
  return process.env.UPLOADS_PATH ?? path.join(process.cwd(), "uploads");
}

export const ALLOWED_MIME = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
export type AllowedMime = (typeof ALLOWED_MIME)[number];

/** Soft ceiling for teaching demos (keeps disk + multipart simple). */
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;

export type UploadPurpose = "post" | "avatar";

const EXT_BY_MIME: Record<AllowedMime, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

const MIME_BY_EXT: Record<string, AllowedMime> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
};

/** Relative path: posts|avatars/<userId>/<uuid>.<ext> — matches posts.media_path CHECK. */
const REL_PATH_RE = /^(posts|avatars)\/[1-9]\d{0,15}\/[a-f0-9-]{36}\.(jpg|jpeg|png|webp|gif)$/;

export function isAllowedMime(mime: string): mime is AllowedMime {
  return (ALLOWED_MIME as readonly string[]).includes(mime);
}

/**
 * Sniff magic bytes so Content-Type / client claims cannot smuggle non-images.
 * Returns null when the buffer is not a recognized image.
 */
export function sniffImageMime(buf: Buffer): AllowedMime | null {
  if (buf.length < 12) return null;
  // JPEG SOI
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  // GIF87a / GIF89a
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return "image/gif";
  // WEBP: RIFF....WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

export function mediaUrlForPath(relPath: string): string {
  return "/api/media/" + relPath.split("/").map(encodeURIComponent).join("/");
}

/** Validate a relative media path from the client / DB before touching disk. */
export function assertSafeRelPath(relPath: string): string {
  if (typeof relPath !== "string" || !REL_PATH_RE.test(relPath)) {
    throw new UploadError("Invalid media path", "media_path");
  }
  return relPath;
}

/**
 * Resolve a relative upload path to an absolute file under uploads/.
 * Rejects anything that escapes the uploads directory (symlink / .. tricks).
 */
export function resolveUploadPath(relPath: string): string {
  const safe = assertSafeRelPath(relPath);
  const segments = safe.split("/");
  // Default root is statically scoped to cwd/uploads (Turbopack-friendly).
  const override = process.env.UPLOADS_PATH;
  const abs = override
    ? path.resolve(/*turbopackIgnore: true*/ override, ...segments)
    : path.join(process.cwd(), "uploads", ...segments);
  const root = override
    ? path.resolve(/*turbopackIgnore: true*/ override) + path.sep
    : path.join(process.cwd(), "uploads") + path.sep;
  if (!abs.startsWith(root)) {
    throw new UploadError("Invalid media path", "media_path");
  }
  return abs;
}

export function ensureUploadsRoot() {
  const root = getUploadsRoot();
  fs.mkdirSync(/*turbopackIgnore: true*/ root, { recursive: true });
}

export interface SavedUpload {
  media_path: string;
  media_mime: AllowedMime;
  url: string;
  bytes: number;
}

/**
 * Validate + write an image buffer under uploads/<purpose>s/<userId>/<uuid>.ext.
 * Declared MIME must match magic bytes; size ≤ MAX_UPLOAD_BYTES.
 */
export function saveImageUpload(opts: {
  userId: number;
  purpose: UploadPurpose;
  buffer: Buffer;
  declaredMime?: string | null;
}): SavedUpload {
  if (!Number.isSafeInteger(opts.userId) || opts.userId < 1) {
    throw new UploadError("Invalid user", "user_id");
  }
  if (opts.buffer.length === 0) {
    throw new UploadError("Empty file", "file");
  }
  if (opts.buffer.length > MAX_UPLOAD_BYTES) {
    throw new UploadError(
      "Image must be at most " + MAX_UPLOAD_BYTES / (1024 * 1024) + " MB",
      "file",
    );
  }

  const sniffed = sniffImageMime(opts.buffer);
  if (!sniffed) {
    throw new UploadError("File must be a JPEG, PNG, WebP, or GIF image", "file");
  }
  if (opts.declaredMime) {
    const declared = opts.declaredMime.split(";")[0]!.trim().toLowerCase();
    if (!isAllowedMime(declared)) {
      throw new UploadError(
        "Allowed types: image/jpeg, image/png, image/webp, image/gif",
        "file",
      );
    }
    if (declared !== sniffed) {
      // Client lied about type relative to bytes — reject rather than trust Content-Type.
      throw new UploadError("Content-Type does not match file contents", "file");
    }
  }

  const mime = sniffed;
  const folder = opts.purpose === "avatar" ? "avatars" : "posts";
  const id = crypto.randomUUID();
  const relPath = folder + "/" + opts.userId + "/" + id + "." + EXT_BY_MIME[mime];

  ensureUploadsRoot();
  const abs = resolveUploadPath(relPath);
  fs.mkdirSync(/*turbopackIgnore: true*/ path.dirname(abs), { recursive: true });
  fs.writeFileSync(/*turbopackIgnore: true*/ abs, opts.buffer, { flag: "wx" });

  return {
    media_path: relPath,
    media_mime: mime,
    url: mediaUrlForPath(relPath),
    bytes: opts.buffer.length,
  };
}

/** Read a stored upload for serving. Returns null if missing. */
export function readUpload(relPath: string): { buffer: Buffer; mime: AllowedMime } | null {
  const abs = resolveUploadPath(relPath);
  if (!fs.existsSync(/*turbopackIgnore: true*/ abs) || !fs.statSync(/*turbopackIgnore: true*/ abs).isFile()) {
    return null;
  }
  const ext = path.extname(abs).slice(1).toLowerCase();
  const mime = MIME_BY_EXT[ext];
  if (!mime) return null;
  const buffer = fs.readFileSync(/*turbopackIgnore: true*/ abs);
  // Re-sniff on serve so a swapped file cannot change response type loosely.
  const sniffed = sniffImageMime(buffer);
  if (sniffed !== mime) return null;
  return { buffer, mime };
}

/** Best-effort delete when a post is removed or avatar replaced. */
export function tryDeleteUpload(relPath: string | null | undefined) {
  if (!relPath) return;
  try {
    const abs = resolveUploadPath(relPath);
    if (fs.existsSync(/*turbopackIgnore: true*/ abs)) fs.unlinkSync(/*turbopackIgnore: true*/ abs);
  } catch {
    /* ignore invalid / missing paths */
  }
}

/** Extract relative path from a /api/media/... avatar_url, or null. */
export function relPathFromMediaUrl(url: string | null | undefined): string | null {
  if (!url || typeof url !== "string") return null;
  if (!url.startsWith("/api/media/")) return null;
  const raw = url.slice("/api/media/".length);
  try {
    const parts = raw.split("/").map((p) => decodeURIComponent(p));
    return assertSafeRelPath(parts.join("/"));
  } catch {
    return null;
  }
}
