import { getUnreadNotificationCount } from "@/lib/db";
import { json, requireAuth, route, withTrace } from "@/app/api/_lib/http";

export const GET = route(async (req: Request) => {
  const auth = await requireAuth(req);
  if ("error" in auth) return auth.error;
  const result = getUnreadNotificationCount(auth.viewer.id);
  return json(withTrace(req, { unread_count: result.unread_count }, [result.trace]));
});
