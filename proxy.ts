import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

/**
 * proxy.ts — request gate for /api/* (owner: Database Manager).
 *
 * BUG-009: Next.js decodes dynamic route params itself and turns an invalid
 * percent-escape such as "%ZZ" or "%E0%A4%A" into a plain-text 500 before the
 * route handler runs. Such a path can never match a user or post, so answer
 * with the API's JSON 404 here instead. Valid encodings pass through unchanged.
 */
export function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  for (const segment of pathname.split("/")) {
    try {
      decodeURIComponent(segment);
    } catch {
      return NextResponse.json(
        { error: { code: "NOT_FOUND", message: "Not found" } },
        { status: 404, headers: { "Cache-Control": "no-store" } },
      );
    }
  }
  return NextResponse.next();
}

export const config = {
  matcher: "/api/:path*",
};
