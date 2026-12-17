/**
 * GET /api/media/[...path] — serve a local upload safely.
 * Path must match posts|avatars/<userId>/<uuid>.<ext> under uploads/.
 */
import { NextResponse } from "next/server";
import { notFound, route } from "@/app/api/_lib/http";
import { readUpload } from "@/lib/uploads";

type Ctx = { params: Promise<{ path: string[] }> };

export const GET = route(async (_req: Request, ctx: Ctx) => {
  const parts = (await ctx.params).path ?? [];
  if (parts.length === 0) return notFound();
  // Decode each segment; reject empty / . / .. early.
  const decoded: string[] = [];
  for (const p of parts) {
    let s: string;
    try {
      s = decodeURIComponent(p);
    } catch {
      return notFound();
    }
    if (!s || s === "." || s === ".." || s.includes("/") || s.includes("\\") || s.includes("\0")) {
      return notFound();
    }
    decoded.push(s);
  }
  const rel = decoded.join("/");
  let file: ReturnType<typeof readUpload>;
  try {
    file = readUpload(rel);
  } catch {
    return notFound();
  }
  if (!file) return notFound();

  return new NextResponse(new Uint8Array(file.buffer), {
    status: 200,
    headers: {
      "Content-Type": file.mime,
      "Content-Length": String(file.buffer.length),
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": 'inline; filename="' + decoded[decoded.length - 1] + '"',
    },
  });
});
