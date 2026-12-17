import { listConversations, openConversation } from "@/lib/db";
import {
  BadRequest,
  checkOrigin,
  json,
  readJson,
  requireAuth,
  requireString,
  route,
  withTrace,
} from "@/app/api/_lib/http";

export const GET = route(async (req: Request) => {
  const auth = await requireAuth(req);
  if ("error" in auth) return auth.error;
  const result = listConversations(auth.viewer.id);
  return json(withTrace(req, { conversations: result.conversations }, [result.trace]));
});

export const POST = route(async (req: Request) => {
  const csrf = checkOrigin(req);
  if (csrf) return csrf;
  const auth = await requireAuth(req);
  if ("error" in auth) return auth.error;
  const body = await readJson(req);
  const username = requireString(body, "username").trim();
  if (!username) throw new BadRequest("username is required", "username");
  const result = openConversation(auth.viewer.id, username);
  return json(
    {
      conversation: result.conversation,
      created: result.created,
      trace: result.trace,
    },
    result.created ? 201 : 200,
  );
});
