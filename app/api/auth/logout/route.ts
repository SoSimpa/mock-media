import { checkOrigin, clearAuthCookie, json, route } from "@/app/api/_lib/http";


export const POST = route(async (req: Request) => {
  const csrf = checkOrigin(req);
  if (csrf) return csrf;
  const res = json({ ok: true });
  clearAuthCookie(res);
  return res;
});
