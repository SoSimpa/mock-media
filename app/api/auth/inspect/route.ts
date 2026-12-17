import { decodeJwtForDisplay, verifyJwt } from "@/lib/auth";
import { getUserById, getUserTokenVersion } from "@/lib/db";
import { json, readToken, route } from "@/app/api/_lib/http";


/** Educational: decoded parts of the caller's own httpOnly cookie. Never returns the raw token. */
export const GET = route(async (req: Request) => {
  const token = readToken(req);
  if (!token) {
    return json({ token_state: "logged_out", header: null, payload: null, signature: "", expires_at: null });
  }
  const decoded = decodeJwtForDisplay(token);
  if (!decoded) {
    return json({ token_state: "invalid", header: null, payload: null, signature: "", expires_at: null });
  }
  const verified = await verifyJwt(token);
  let state: "valid" | "expired" | "invalid" = verified.ok ? "valid" : verified.reason === "expired" ? "expired" : "invalid";
  if (verified.ok && !getUserById(verified.userId)) state = "invalid";
  if (verified.ok && verified.payload.tv !== getUserTokenVersion(verified.userId)) state = "invalid";
  const exp = decoded.payload.exp;
  return json({
    token_state: state,
    header: decoded.header,
    payload: decoded.payload,
    signature: decoded.signature,
    expires_at: typeof exp === "number" ? new Date(exp * 1000).toISOString() : null,
  });
});
