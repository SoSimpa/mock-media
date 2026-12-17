import {
  describeHash,
  hashPassword,
  signJwt,
  validateStrongPassword,
  verifyPassword,
} from "@/lib/auth";
import { changePasswordHash, getPasswordHashForUser, getUserById, SQL } from "@/lib/db";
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

/** POST — change password (current + strength); bumps token_version; re-issues JWT. */
export const POST = route(async (req: Request) => {
  const csrf = checkOrigin(req);
  if (csrf) return csrf;
  const auth = await requireAuth(req);
  if ("error" in auth) return auth.error;

  const body = await readJson(req);
  const current_password = requireString(body, "current_password");
  const new_password = requireString(body, "new_password");

  const problem = validateStrongPassword(new_password);
  if (problem) return apiError("VALIDATION_ERROR", problem, "new_password");

  const hash = getPasswordHashForUser(auth.viewer.id);
  if (!hash || !(await verifyPassword(current_password, hash))) {
    return apiError("INVALID_CREDENTIALS", "Current password is incorrect", "current_password");
  }
  if (await verifyPassword(new_password, hash)) {
    return apiError("VALIDATION_ERROR", "New password must differ from the current one", "new_password");
  }

  const { hash: nextHash, details } = await (async () => {
    const h = await hashPassword(new_password);
    return { hash: h, details: describeHash(h) };
  })();

  const { token_version, trace } = changePasswordHash(auth.viewer.id, nextHash);
  const user = getUserById(auth.viewer.id)!;
  const signed = await signJwt({
    id: user.id,
    username: user.username,
    token_version,
  });

  const res = json({
    ok: true,
    token_version,
    under_the_hood: {
      algorithm: details.algorithm,
      cost: details.cost,
      salt: details.salt,
      hash: details.hash,
      stored_in: "users.password_hash",
      sql: SQL.updatePasswordAndBumpTv,
      jwt: jwtDetails(signed.token),
      note: "token_version bumped; other sessions with an older tv fail verification.",
    },
    trace: [trace],
  });
  setAuthCookie(res, signed.token);
  return res;
});
