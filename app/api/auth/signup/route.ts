import {
  describeHash,
  hashPassword,
  isValidAvatarUrl,
  isValidEmail,
  isValidUsername,
  signJwt,
  validatePassword,
} from "@/lib/auth";
import { createUser, getDb, SQL } from "@/lib/db";
import { checkRateLimit, clientKey, SIGNUP_RATE } from "@/lib/rate-limit";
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


export const POST = route(async (req: Request) => {
  const csrf = checkOrigin(req);
  if (csrf) return csrf;
  const limited = checkRateLimit(clientKey(req, "signup"), SIGNUP_RATE.limit, SIGNUP_RATE.windowMs);
  if (!limited.allowed) {
    return apiError(
      "RATE_LIMITED",
      "Too many signup attempts. Try again in " + limited.retryAfterSec + " seconds.",
    );
  }
  const body = await readJson(req);

  const username = requireString(body, "username").trim().toLowerCase();
  const email = requireString(body, "email").trim().toLowerCase();
  const display_name = requireString(body, "display_name").trim();
  const password = requireString(body, "password");
  const avatar = body.avatar_url;

  if (!isValidUsername(username)) {
    return apiError("VALIDATION_ERROR", "Username must be 3-30 characters: a-z, 0-9, underscore", "username");
  }
  if (!isValidEmail(email)) return apiError("VALIDATION_ERROR", "Enter a valid email address", "email");
  if (display_name.length < 1 || display_name.length > 50) {
    return apiError("VALIDATION_ERROR", "Display name must be 1-50 characters", "display_name");
  }
  const pwProblem = validatePassword(password);
  if (pwProblem) return apiError("VALIDATION_ERROR", pwProblem, "password");
  if (avatar !== undefined && avatar !== null && avatar !== "") {
    if (typeof avatar !== "string" || !isValidAvatarUrl(avatar)) {
      return apiError("VALIDATION_ERROR", "Avatar URL must start with http://, https:// or /", "avatar_url");
    }
  }

  const { hash, details } = await (async () => {
    const h = await hashPassword(password);
    return { hash: h, details: describeHash(h) };
  })();

  const user = createUser({ username, email, password_hash: hash, display_name });
  if (typeof avatar === "string" && avatar !== "") {
    getDb().prepare("UPDATE users SET avatar_url = @avatar WHERE id = @id").run({ avatar, id: user.id });
  }
  const fresh = (await import("@/lib/db")).getUserById(user.id)!;

  const signed = await signJwt({
    id: fresh.id,
    username: fresh.username,
    token_version: 0,
  });
  const res = json(
    {
      user: toPublic(fresh),
      under_the_hood: {
        algorithm: details.algorithm,
        cost: details.cost,
        salt: details.salt,
        hash: details.hash,
        stored_in: "users.password_hash",
        sql: SQL.insertUser,
        jwt: jwtDetails(signed.token),
      },
    },
    201,
  );
  setAuthCookie(res, signed.token);
  return res;
});
