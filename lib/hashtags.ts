/**
 * Hashtag parsing shared by create/edit post and unit tests.
 * Tags are lowercase [a-z0-9_], length 1–50, capped per body.
 */

export const HASHTAG_MAX_LEN = 50;
export const HASHTAG_MAX_PER_POST = 10;

/** Capture group 1 = tag without leading #. Case-insensitive; normalize with toLowerCase. */
export const HASHTAG_RE = /#([a-z0-9_]{1,50})\b/gi;

/**
 * Extract unique hashtags from a post body.
 * - Lowercased
 * - Deduped (first occurrence wins order)
 * - At most HASHTAG_MAX_PER_POST tags
 * - Invalid / empty tokens skipped
 */
export function parseHashtags(body: string, limit = HASHTAG_MAX_PER_POST): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const max = Math.max(0, Math.min(50, Math.floor(limit)));
  for (const m of body.matchAll(HASHTAG_RE)) {
    const tag = (m[1] ?? "").toLowerCase();
    if (!tag || tag.length > HASHTAG_MAX_LEN) continue;
    if (!/^[a-z0-9_]+$/.test(tag)) continue;
    if (seen.has(tag)) continue;
    seen.add(tag);
    found.push(tag);
    if (found.length >= max) break;
  }
  return found;
}

/** Normalize a raw tag path/query param to a stored tag, or null if invalid. */
export function normalizeTag(raw: string): string | null {
  const tag = raw.trim().toLowerCase().replace(/^#/, "");
  if (!/^[a-z0-9_]{1,50}$/.test(tag)) return null;
  return tag;
}
