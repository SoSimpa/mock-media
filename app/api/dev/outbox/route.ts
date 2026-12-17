import { devOutboxEnabled } from "@/lib/auth";
import { listEmailOutbox } from "@/lib/db";
import { json, notFound, route, withTrace } from "@/app/api/_lib/http";

/** GET — fake email outbox (non-production, or DEBUG_ENDPOINTS=1). */
export const GET = route(async (req: Request) => {
  if (!devOutboxEnabled()) return notFound();
  const url = new URL(req.url);
  const limit = Number(url.searchParams.get("limit") ?? "50");
  const { rows, trace } = listEmailOutbox(Number.isFinite(limit) ? limit : 50);
  return json(withTrace(req, { messages: rows }, [trace]));
});
