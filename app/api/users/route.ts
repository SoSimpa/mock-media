import { listUsers } from "@/lib/db";
import { getViewer, json, route, withTrace } from "@/app/api/_lib/http";

export const runtime = "nodejs";

export const GET = route(async (req: Request) => {
  const viewer = await getViewer(req);
  const { users, trace } = listUsers(viewer?.id ?? null);
  return json(withTrace(req, { users }, [trace]));
});
