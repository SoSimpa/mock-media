import { isValidAvatarUrl } from "@/lib/auth";
import { getProfile, updateProfile } from "@/lib/db";
import {
  apiError,
  checkOrigin,
  getViewer,
  json,
  notFound,
  readJson,
  requireAuth,
  requireString,
  route,
  withTrace,
} from "@/app/api/_lib/http";


type Ctx = { params: Promise<{ username: string }> };

export const GET = route(async (req: Request, ctx: Ctx) => {
  const { username } = await ctx.params;
  const viewer = await getViewer(req);
  const { profile, trace } = getProfile(username, viewer?.id ?? null);
  if (!profile) return notFound();
  return json(withTrace(req, { profile }, [trace]));
});

/** PATCH — edit own profile (display_name, bio, avatar_url). */
export const PATCH = route(async (req: Request, ctx: Ctx) => {
  const csrf = checkOrigin(req);
  if (csrf) return csrf;
  const auth = await requireAuth(req);
  if ("error" in auth) return auth.error;

  const { username } = await ctx.params;
  if (username.toLowerCase() !== auth.viewer.user.username) {
    return apiError("FORBIDDEN", "You can only edit your own profile");
  }

  const body = await readJson(req);
  const display_name = requireString(body, "display_name").trim();
  if (display_name.length < 1 || display_name.length > 50) {
    return apiError("VALIDATION_ERROR", "Display name must be 1-50 characters", "display_name");
  }

  let bio: string | null = null;
  if (body.bio !== undefined && body.bio !== null) {
    if (typeof body.bio !== "string") return apiError("VALIDATION_ERROR", "Bio must be text", "bio");
    bio = body.bio;
  }

  let avatar_url: string | null = null;
  if (body.avatar_url !== undefined && body.avatar_url !== null && body.avatar_url !== "") {
    if (typeof body.avatar_url !== "string" || !isValidAvatarUrl(body.avatar_url)) {
      return apiError(
        "VALIDATION_ERROR",
        "Avatar URL must start with http://, https:// or /",
        "avatar_url",
      );
    }
    avatar_url = body.avatar_url;
  } else if (body.avatar_url === "" || body.avatar_url === null) {
    avatar_url = null;
  }

  const { profile, trace } = updateProfile(auth.viewer.id, { display_name, bio, avatar_url });
  return json({ profile, trace });
});
