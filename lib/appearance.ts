/**
 * Appearance prefs: theme / text size / a11y / density.
 * Cookie mm_prefs is readable by the inline boot script (no flash).
 * Logged-in users also persist to user_settings.
 */
import { APPEARANCE_COOKIE } from "./auth";
import type { AppearanceDensity, AppearanceTextSize, AppearanceTheme } from "./db";

export { APPEARANCE_COOKIE };

export interface AppearancePrefs {
  theme: AppearanceTheme;
  text_size: AppearanceTextSize;
  reduced_motion: boolean;
  high_contrast: boolean;
  density: AppearanceDensity;
}

export const DEFAULT_APPEARANCE: AppearancePrefs = {
  theme: "system",
  text_size: "default",
  reduced_motion: false,
  high_contrast: false,
  density: "comfortable",
};

export function isAppearanceTheme(v: unknown): v is AppearanceTheme {
  return v === "light" || v === "dark" || v === "system";
}

export function isAppearanceTextSize(v: unknown): v is AppearanceTextSize {
  return v === "s" || v === "default" || v === "l" || v === "xl";
}

export function isAppearanceDensity(v: unknown): v is AppearanceDensity {
  return v === "comfortable" || v === "compact";
}

/** Parse cookie value (compact query-string style). */
export function parseAppearanceCookie(raw: string | undefined | null): AppearancePrefs {
  const out: AppearancePrefs = { ...DEFAULT_APPEARANCE };
  if (!raw) return out;
  try {
    const decoded = decodeURIComponent(raw);
    const params = new URLSearchParams(decoded);
    const theme = params.get("theme");
    const text_size = params.get("text_size");
    const density = params.get("density");
    if (isAppearanceTheme(theme)) out.theme = theme;
    if (isAppearanceTextSize(text_size)) out.text_size = text_size;
    if (isAppearanceDensity(density)) out.density = density;
    out.reduced_motion = params.get("reduced_motion") === "1";
    out.high_contrast = params.get("high_contrast") === "1";
  } catch {
    /* ignore malformed */
  }
  return out;
}

export function serializeAppearanceCookie(prefs: AppearancePrefs): string {
  const params = new URLSearchParams();
  params.set("theme", prefs.theme);
  params.set("text_size", prefs.text_size);
  params.set("density", prefs.density);
  params.set("reduced_motion", prefs.reduced_motion ? "1" : "0");
  params.set("high_contrast", prefs.high_contrast ? "1" : "0");
  return params.toString();
}

export const APPEARANCE_COOKIE_OPTIONS = {
  httpOnly: false,
  sameSite: "lax" as const,
  path: "/",
  secure: process.env.NODE_ENV === "production",
  maxAge: 60 * 60 * 24 * 365, // 1 year
};

/**
 * Inline boot script: read mm_prefs cookie before paint.
 * Applies .dark, data-text-size, data-density, .reduced-motion, .high-contrast.
 */
export const APPEARANCE_BOOT_SCRIPT = `(function(){try{var c=document.cookie.match(/(?:^|; )${APPEARANCE_COOKIE}=([^;]*)/);var raw=c?decodeURIComponent(c[1]):'';var p=new URLSearchParams(raw);var theme=p.get('theme')||'system';var dark=theme==='dark'||(theme!=='light'&&window.matchMedia('(prefers-color-scheme: dark)').matches);var root=document.documentElement;root.classList.toggle('dark',dark);root.style.colorScheme=dark?'dark':'light';var ts=p.get('text_size')||'default';if(['s','default','l','xl'].indexOf(ts)>=0)root.setAttribute('data-text-size',ts);var dens=p.get('density')||'comfortable';if(dens==='compact'||dens==='comfortable')root.setAttribute('data-density',dens);root.classList.toggle('reduced-motion',p.get('reduced_motion')==='1');root.classList.toggle('high-contrast',p.get('high_contrast')==='1')}catch(e){}})();`;
