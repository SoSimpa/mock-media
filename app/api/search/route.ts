import { searchHashtags, searchPosts, searchUsers } from "@/lib/db";
import { apiError, getViewer, json, route, withTrace } from "@/app/api/_lib/http";

export const GET = route(async (req: Request) => {
  const q = new URL(req.url).searchParams;
  const query = (q.get("q") ?? "").trim();
  if (query.length > 200) {
    return apiError("VALIDATION_ERROR", "q must be at most 200 characters", "q");
  }

  let limit = 20;
  const limitRaw = q.get("limit");
  if (limitRaw !== null) {
    if (!/^\d{1,4}$/.test(limitRaw) || Number(limitRaw) < 1) {
      return apiError("VALIDATION_ERROR", "limit must be a positive integer", "limit");
    }
    limit = Math.min(50, Number(limitRaw));
  }

  const typeRaw = (q.get("type") ?? "all").toLowerCase();
  if (!["all", "users", "posts", "hashtags"].includes(typeRaw)) {
    return apiError("VALIDATION_ERROR", "type must be all, users, posts, or hashtags", "type");
  }

  const viewer = await getViewer(req);
  const viewerId = viewer?.id ?? null;
  const traces = [];
  const wantUsers = typeRaw === "all" || typeRaw === "users";
  const wantPosts = typeRaw === "all" || typeRaw === "posts";
  const wantTags = typeRaw === "all" || typeRaw === "hashtags";

  const users = wantUsers ? searchUsers(query, viewerId, limit) : null;
  const posts = wantPosts ? searchPosts(query, viewerId, limit) : null;
  const hashtags = wantTags ? searchHashtags(query, limit) : null;

  if (users) traces.push(users.trace);
  if (posts) traces.push(posts.trace);
  if (hashtags) traces.push(hashtags.trace);

  const fts_query = users?.fts_query ?? posts?.fts_query ?? hashtags?.fts_query ?? null;

  return json(
    withTrace(
      req,
      {
        q: query,
        fts_query,
        users: users?.users ?? [],
        posts: posts?.posts ?? [],
        hashtags: hashtags?.hashtags ?? [],
      },
      traces,
    ),
  );
});
