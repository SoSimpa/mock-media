/**
 * lib/uploads.ts — local-disk image + video storage for posts and avatars.
 * Owner: Database Manager. SERVER ONLY (filesystem).
 *
 * Files live under uploads/ (gitignored). DB stores relative paths
 * (posts.media_path / media.path) or site-relative /api/media/… URLs.
 * No ffmpeg: video duration from MP4 mvhd when present; optional client poster.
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

export const ALLOWED_IMAGE_MIME = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
export const ALLOWED_VIDEO_MIME = ["video/mp4", "video/webm"] as const;
export const ALLOWED_MIME = [...ALLOWED_IMAGE_MIME, ...ALLOWED_VIDEO_MIME] as const;
export type AllowedImageMime = (typeof ALLOWED_IMAGE_MIME)[number];
export type AllowedVideoMime = (typeof ALLOWED_VIDEO_MIME)[number];
export type AllowedMime = (typeof ALLOWED_MIME)[number];

/** Soft ceiling for images (teaching demos). */
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
/** Video ceiling (~50 MB). */
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
/** Reject videos longer than 3 minutes when duration is parseable. */
export const MAX_VIDEO_DURATION_MS = 180_000;

export type UploadPurpose = "post" | "avatar";

const EXT_BY_MIME: Record<AllowedMime, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "video/webm": "webm",
};

const MIME_BY_EXT: Record<string, AllowedMime> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  mp4: "video/mp4",
  webm: "video/webm",
};

/** Relative path: posts|avatars/<userId>/<uuid>.<ext> */
const REL_PATH_RE =
  /^(posts|avatars)\/[1-9]\d{0,15}\/[a-f0-9-]{36}\.(jpg|jpeg|png|webp|gif|mp4|webm)$/;

export function isAllowedMime(mime: string): mime is AllowedMime {
  return (ALLOWED_MIME as readonly string[]).includes(mime);
}

export function isAllowedImageMime(mime: string): mime is AllowedImageMime {
  return (ALLOWED_IMAGE_MIME as readonly string[]).includes(mime);
}

export function sniffImageMime(buf: Buffer): AllowedImageMime | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return "image/gif";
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

/** Magic-byte sniff for mp4 (ftyp) / webm (EBML). */
export function sniffVideoMime(buf: Buffer): AllowedVideoMime | null {
  if (buf.length < 12) return null;
  // ISO BMFF: size(4) + 'ftyp'
  if (buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70) {
    return "video/mp4";
  }
  // EBML / WebM
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return "video/webm";
  }
  return null;
}

export function sniffMediaMime(buf: Buffer): AllowedMime | null {
  return sniffImageMime(buf) ?? sniffVideoMime(buf);
}

/**
 * Best-effort MP4 duration from mvhd (no ffmpeg). Returns null if not found.
 * Walks top-level boxes looking for moov/mvhd.
 */
export function parseMp4DurationMs(buf: Buffer): number | null {
  function readU32(offset: number) {
    if (offset + 4 > buf.length) return null;
    return buf.readUInt32BE(offset);
  }
  function walk(start: number, end: number, depth: number): number | null {
    if (depth > 8) return null;
    let off = start;
    while (off + 8 <= end) {
      let size = readU32(off);
      if (size === null) return null;
      const type = buf.toString("ascii", off + 4, off + 8);
      let header = 8;
      if (size === 1) {
        if (off + 16 > end) return null;
        const big = buf.readBigUInt64BE(off + 8);
        if (big > BigInt(Number.MAX_SAFE_INTEGER)) return null;
        size = Number(big);
        header = 16;
      } else if (size === 0) {
        size = end - off;
      }
      if (size < header || off + size > end) return null;
      const contentStart = off + header;
      const contentEnd = off + size;
      if (type === "moov" || type === "trak" || type === "mdia" || type === "minf") {
        const nested = walk(contentStart, contentEnd, depth + 1);
        if (nested !== null) return nested;
      }
      if (type === "mvhd") {
        if (contentStart + 1 > contentEnd) return null;
        const version = buf[contentStart]!;
        if (version === 0 && contentStart + 20 <= contentEnd) {
          const timescale = readU32(contentStart + 12);
          const duration = readU32(contentStart + 16);
          if (timescale && duration !== null && timescale > 0) {
            return Math.round((duration / timescale) * 1000);
          }
        }
        if (version === 1 && contentStart + 32 <= contentEnd) {
          const timescale = readU32(contentStart + 20);
          if (!timescale) return null;
          const high = buf.readUInt32BE(contentStart + 24);
          const low = buf.readUInt32BE(contentStart + 28);
          const duration = high * 2 ** 32 + low;
          return Math.round((duration / timescale) * 1000);
        }
      }
      off += size;
    }
    return null;
  }
  return walk(0, buf.length, 0);
}

export function mediaUrlForPath(relPath: string): string {
  return "/api/media/" + relPath.split("/").map(encodeURIComponent).join("/");
}

export function assertSafeRelPath(relPath: string): string {
  if (typeof relPath !== "string" || !REL_PATH_RE.test(relPath)) {
    throw new UploadError("Invalid media path", "media_path");
  }
  return relPath;
}

export function resolveUploadPath(relPath: string): string {
  const safe = assertSafeRelPath(relPath);
  const segments = safe.split("/");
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
  kind: "image" | "video";
  duration_ms: number | null;
}

function writeUpload(opts: {
  userId: number;
  purpose: UploadPurpose;
  buffer: Buffer;
  mime: AllowedMime;
}): SavedUpload {
  const folder = opts.purpose === "avatar" ? "avatars" : "posts";
  if (opts.purpose === "avatar" && !isAllowedImageMime(opts.mime)) {
    throw new UploadError("Avatars must be images", "file");
  }
  const id = crypto.randomUUID();
  const relPath = folder + "/" + opts.userId + "/" + id + "." + EXT_BY_MIME[opts.mime];
  ensureUploadsRoot();
  const abs = resolveUploadPath(relPath);
  fs.mkdirSync(/*turbopackIgnore: true*/ path.dirname(abs), { recursive: true });
  fs.writeFileSync(/*turbopackIgnore: true*/ abs, opts.buffer, { flag: "wx" });
  const kind = isAllowedImageMime(opts.mime) ? "image" : "video";
  let duration_ms: number | null = null;
  if (opts.mime === "video/mp4") {
    duration_ms = parseMp4DurationMs(opts.buffer);
  }
  return {
    media_path: relPath,
    media_mime: opts.mime,
    url: mediaUrlForPath(relPath),
    bytes: opts.buffer.length,
    kind,
    duration_ms,
  };
}

export function saveImageUpload(opts: {
  userId: number;
  purpose: UploadPurpose;
  buffer: Buffer;
  declaredMime?: string | null;
}): SavedUpload {
  if (!Number.isSafeInteger(opts.userId) || opts.userId < 1) {
    throw new UploadError("Invalid user", "user_id");
  }
  if (opts.buffer.length === 0) throw new UploadError("Empty file", "file");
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
    if (!isAllowedImageMime(declared)) {
      throw new UploadError("Allowed types: image/jpeg, image/png, image/webp, image/gif", "file");
    }
    if (declared !== sniffed) {
      throw new UploadError("Content-Type does not match file contents", "file");
    }
  }
  return writeUpload({ userId: opts.userId, purpose: opts.purpose, buffer: opts.buffer, mime: sniffed });
}

export function saveVideoUpload(opts: {
  userId: number;
  buffer: Buffer;
  declaredMime?: string | null;
  posterBuffer?: Buffer | null;
  posterDeclaredMime?: string | null;
}): SavedUpload & { poster_path: string | null; poster_url: string | null } {
  if (!Number.isSafeInteger(opts.userId) || opts.userId < 1) {
    throw new UploadError("Invalid user", "user_id");
  }
  if (opts.buffer.length === 0) throw new UploadError("Empty file", "file");
  if (opts.buffer.length > MAX_VIDEO_BYTES) {
    throw new UploadError("Video must be at most 50 MB", "file");
  }
  const sniffed = sniffVideoMime(opts.buffer);
  if (!sniffed) {
    throw new UploadError("File must be an MP4 or WebM video", "file");
  }
  if (opts.declaredMime) {
    const declared = opts.declaredMime.split(";")[0]!.trim().toLowerCase();
    if (declared !== "video/mp4" && declared !== "video/webm") {
      throw new UploadError("Allowed types: video/mp4, video/webm", "file");
    }
    if (declared !== sniffed) {
      throw new UploadError("Content-Type does not match file contents", "file");
    }
  }
  if (sniffed === "video/mp4") {
    const dur = parseMp4DurationMs(opts.buffer);
    if (dur !== null && dur > MAX_VIDEO_DURATION_MS) {
      throw new UploadError("Video must be at most 3 minutes", "file");
    }
  }

  const saved = writeUpload({
    userId: opts.userId,
    purpose: "post",
    buffer: opts.buffer,
    mime: sniffed,
  });

  let poster_path: string | null = null;
  let poster_url: string | null = null;
  if (opts.posterBuffer && opts.posterBuffer.length > 0) {
    const poster = saveImageUpload({
      userId: opts.userId,
      purpose: "post",
      buffer: opts.posterBuffer,
      declaredMime: opts.posterDeclaredMime,
    });
    poster_path = poster.media_path;
    poster_url = poster.url;
  }

  return { ...saved, poster_path, poster_url };
}

/** Generic post media upload (image or video) from multipart. */
export function savePostMediaUpload(opts: {
  userId: number;
  buffer: Buffer;
  declaredMime?: string | null;
  posterBuffer?: Buffer | null;
  posterDeclaredMime?: string | null;
}): SavedUpload & { poster_path: string | null; poster_url: string | null } {
  const image = sniffImageMime(opts.buffer);
  if (image) {
    const saved = saveImageUpload({
      userId: opts.userId,
      purpose: "post",
      buffer: opts.buffer,
      declaredMime: opts.declaredMime,
    });
    return { ...saved, poster_path: null, poster_url: null };
  }
  return saveVideoUpload(opts);
}

export function readUpload(relPath: string): { buffer: Buffer; mime: AllowedMime } | null {
  const abs = resolveUploadPath(relPath);
  if (!fs.existsSync(/*turbopackIgnore: true*/ abs) || !fs.statSync(/*turbopackIgnore: true*/ abs).isFile()) {
    return null;
  }
  const ext = path.extname(abs).slice(1).toLowerCase();
  const mime = MIME_BY_EXT[ext];
  if (!mime) return null;
  const buffer = fs.readFileSync(/*turbopackIgnore: true*/ abs);
  const sniffed = sniffMediaMime(buffer);
  if (sniffed !== mime) return null;
  return { buffer, mime };
}

export function tryDeleteUpload(relPath: string | null | undefined) {
  if (!relPath) return;
  try {
    const abs = resolveUploadPath(relPath);
    if (fs.existsSync(/*turbopackIgnore: true*/ abs)) fs.unlinkSync(/*turbopackIgnore: true*/ abs);
  } catch {
    /* ignore */
  }
}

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
