import { describeHash, signJwt, verifyPassword } from "@/lib/auth";
import { findUserForLogin, SQL } from "@/lib/db";
import { checkRateLimit, clientKey, LOGIN_RATE } from "@/lib/rate-limit";
import {
  apiError,
  checkOrigin,
  json,
  jwtDetails,
  readJson,
  requireString,
  route,
  setAuthCookie,
  toPublic,
} from "@/app/api/_lib/http";


// Compared against when the user does not exist, so unknown-user and wrong-password
// responses take similar time (reduces user enumeration by timing).
const DUMMY_HASH = "$2b$10$med6V2QdzUWve9WKX45wpui3WLDzJu5ZQ81HqWq/E1RtiN02HRHa2";

export const POST = route(async (req: Request) => {
  const csrf = checkOrigin(req);
  if (csrf) return csrf;
  const limited = checkRateLimit(clientKey(req, "login"), LOGIN_RATE.limit, LOGIN_RATE.windowMs);
  if (!limited.allowed) {
    return apiError(
      "RATE_LIMITED",
      "Too many login attempts. Try again in " + limited.retryAfterSec + " seconds.",
    );
  }
  const body = await readJson(req);
  const login = requireString(body, "username").trim();
  const password = requireString(body, "password");

  const user = login.length > 0 && login.length <= 254 ? findUserForLogin(login) : null;
  const match = await verifyPassword(password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !match) return apiError("INVALID_CREDENTIALS", "Invalid username or password");

  const signed = await signJwt({
    id: user.id,
    username: user.username,
    token_version: user.token_version,
  });
  const details = describeHash(user.password_hash);
  const res = json({
    user: toPublic({ ...user, updated_at: user.created_at }),
    under_the_hood: {
      password_check: {
        algorithm: "bcrypt",
        cost: details.cost,
        stored_hash: user.password_hash,
        match: true,
      },
      sql: SQL.loginLookup,
      jwt: jwtDetails(signed.token),
    },
  });
  setAuthCookie(res, signed.token);
  return res;
});
