import { isValidUsername, verifyPassword } from "@/lib/auth";
import { changeUsername, getPasswordHashForUser, SQL } from "@/lib/db";
import {
  apiError,
  checkOrigin,
  json,
  jwtDetails,
  readJson,
  requireAuth,
  requireString,
  route,
  setAuthCookie,
} from "@/app/api/_lib/http";
import { signJwt } from "@/lib/auth";

/** POST — change username (re-enter password; uniqueness enforced). */
export const POST = route(async (req: Request) => {
  const csrf = checkOrigin(req);
  if (csrf) return csrf;
  const auth = await requireAuth(req);
  if ("error" in auth) return auth.error;

  const body = await readJson(req);
  const username = requireString(body, "username").trim().toLowerCase();
  const password = requireString(body, "password");

  if (!isValidUsername(username)) {
    return apiError(
      "VALIDATION_ERROR",
      "Username must be 3-30 characters: a-z, 0-9, underscore",
      "username",
    );
  }
  if (username === auth.viewer.user.username) {
    return apiError("VALIDATION_ERROR", "That is already your username", "username");
  }

  const hash = getPasswordHashForUser(auth.viewer.id);
  if (!hash || !(await verifyPassword(password, hash))) {
    return apiError("INVALID_CREDENTIALS", "Current password is incorrect", "password");
  }

  const { user, trace } = changeUsername(auth.viewer.id, username);
  const { getUserTokenVersion } = await import("@/lib/db");
  const signed = await signJwt({
    id: user.id,
    username: user.username,
    token_version: getUserTokenVersion(user.id),
  });
  const res = json({
    user,
    under_the_hood: {
      sql: SQL.updateUsername,
      jwt: jwtDetails(signed.token),
    },
    trace: [trace],
  });
  setAuthCookie(res, signed.token);
  return res;
});
