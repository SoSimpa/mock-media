import { clearAuthCookie, json, route } from "@/app/api/_lib/http";

export const runtime = "nodejs";

export const POST = route(async () => {
  const res = json({ ok: true });
  clearAuthCookie(res);
  return res;
});
