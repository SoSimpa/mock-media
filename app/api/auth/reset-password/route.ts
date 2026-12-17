import {
  describeHash,
  hashPassword,
  hashResetToken,
  signJwt,
  validateStrongPassword,
} from "@/lib/auth";
import {
  changePasswordHash,
  consumePasswordReset,
  findValidPasswordReset,
  getUserById,
  SQL,
} from "@/lib/db";
import { checkRateLimit, clientKey, RESET_RATE } from "@/lib/rate-limit";
import {
  apiError,
  checkOrigin,
  json,
  jwtDetails,
  readJson,
  requireString,
  route,
  setAuthCookie,
} from "@/app/api/_lib/http";

/** POST — { token, new_password }. Single-use hashed token; bumps token_version. */
export const POST = route(async (req: Request) => {
  const csrf = checkOrigin(req);
  if (csrf) return csrf;
  const limited = checkRateLimit(clientKey(req, "reset-password"), RESET_RATE.limit, RESET_RATE.windowMs);
  if (!limited.allowed) {
    return apiError(
      "RATE_LIMITED",
      "Too many reset attempts. Try again in " + limited.retryAfterSec + " seconds.",
    );
  }

  const body = await readJson(req);
  const token = requireString(body, "token");
  const new_password = requireString(body, "new_password");

  const problem = validateStrongPassword(new_password);
  if (problem) return apiError("VALIDATION_ERROR", problem, "new_password");

  const token_hash = hashResetToken(token);
  const row = findValidPasswordReset(token_hash);
  if (!row) {
    return apiError("VALIDATION_ERROR", "Reset link is invalid or expired", "token");
  }

  if (!consumePasswordReset(row.id)) {
    return apiError("VALIDATION_ERROR", "Reset link is invalid or expired", "token");
  }

  const nextHash = await hashPassword(new_password);
  const details = describeHash(nextHash);
  const { token_version, trace } = changePasswordHash(row.user_id, nextHash);
  const user = getUserById(row.user_id)!;
  const signed = await signJwt({
    id: user.id,
    username: user.username,
    token_version,
  });

  const res = json({
    ok: true,
    user: {
      id: user.id,
      username: user.username,
      display_name: user.display_name,
      bio: user.bio,
      avatar_url: user.avatar_url,
      created_at: user.created_at,
    },
    under_the_hood: {
      algorithm: details.algorithm,
      cost: details.cost,
      salt: details.salt,
      hash: details.hash,
      stored_in: "users.password_hash",
      sql: SQL.updatePasswordAndBumpTv,
      jwt: jwtDetails(signed.token),
      note: "Reset token marked used; password_hash replaced; token_version bumped.",
    },
    trace: [trace],
  });
  setAuthCookie(res, signed.token);
  return res;
});
