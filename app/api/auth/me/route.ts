import { getViewer, json, route } from "@/app/api/_lib/http";

export const runtime = "nodejs";

export const GET = route(async (req: Request) => {
  const viewer = await getViewer(req);
  return json({ user: viewer ? viewer.user : null });
});
