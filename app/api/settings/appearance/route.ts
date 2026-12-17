import {
  APPEARANCE_COOKIE,
  APPEARANCE_COOKIE_OPTIONS,
  DEFAULT_APPEARANCE,
  isAppearanceDensity,
  isAppearanceTextSize,
  isAppearanceTheme,
  parseAppearanceCookie,
  serializeAppearanceCookie,
  type AppearancePrefs,
} from "@/lib/appearance";
import { getSettingsForUser, upsertSettingsForUser } from "@/lib/db";
import {
  apiError,
  checkOrigin,
  getViewer,
  json,
  readJson,
  route,
} from "@/app/api/_lib/http";
import { NextResponse } from "next/server";

function cookieFrom(req: Request): string | undefined {
  const header = req.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === APPEARANCE_COOKIE) {
      try {
        return decodeURIComponent(rest.join("="));
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

function setPrefsCookie(res: NextResponse, prefs: AppearancePrefs) {
  res.cookies.set(APPEARANCE_COOKIE, serializeAppearanceCookie(prefs), APPEARANCE_COOKIE_OPTIONS);
}

/** GET — appearance prefs (DB when logged in, else cookie / defaults). */
export const GET = route(async (req: Request) => {
  const viewer = await getViewer(req);
  if (viewer) {
    const { settings, trace } = getSettingsForUser(viewer.id);
    const prefs: AppearancePrefs = {
      theme: settings.theme,
      text_size: settings.text_size,
      reduced_motion: settings.reduced_motion,
      high_contrast: settings.high_contrast,
      density: settings.density,
    };
    const res = json({ prefs, source: "user_settings", trace: [trace] });
    setPrefsCookie(res, prefs);
    return res;
  }
  const prefs = parseAppearanceCookie(cookieFrom(req));
  return json({ prefs, source: "cookie" });
});

/** PUT — update appearance (auth → user_settings + cookie; logged out → cookie only). */
export const PUT = route(async (req: Request) => {
  const csrf = checkOrigin(req);
  if (csrf) return csrf;

  const body = await readJson(req);
  const theme = body.theme ?? DEFAULT_APPEARANCE.theme;
  const text_size = body.text_size ?? DEFAULT_APPEARANCE.text_size;
  const density = body.density ?? DEFAULT_APPEARANCE.density;
  const reduced_motion = Boolean(body.reduced_motion);
  const high_contrast = Boolean(body.high_contrast);

  if (!isAppearanceTheme(theme)) {
    return apiError("VALIDATION_ERROR", "theme must be light, dark, or system", "theme");
  }
  if (!isAppearanceTextSize(text_size)) {
    return apiError("VALIDATION_ERROR", "text_size must be s, default, l, or xl", "text_size");
  }
  if (!isAppearanceDensity(density)) {
    return apiError("VALIDATION_ERROR", "density must be comfortable or compact", "density");
  }

  const prefs: AppearancePrefs = { theme, text_size, density, reduced_motion, high_contrast };

  const viewer = await getViewer(req);
  if (viewer) {
    const { settings, trace } = upsertSettingsForUser(viewer.id, prefs);
    const saved: AppearancePrefs = {
      theme: settings.theme,
      text_size: settings.text_size,
      reduced_motion: settings.reduced_motion,
      high_contrast: settings.high_contrast,
      density: settings.density,
    };
    const res = json({ prefs: saved, source: "user_settings", trace: [trace] });
    setPrefsCookie(res, saved);
    return res;
  }

  const res = json({ prefs, source: "cookie" });
  setPrefsCookie(res, prefs);
  return res;
});
