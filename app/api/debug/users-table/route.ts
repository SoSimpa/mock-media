import { debugEndpointsEnabled } from "@/lib/auth";
import { inspectUsersTable } from "@/lib/db";
import { json, notFound, route } from "@/app/api/_lib/http";

export const runtime = "nodejs";

/** Educational, demo only. Enabled only when DEBUG_ENDPOINTS=1 and NODE_ENV !== "production". */
export const GET = route(async () => {
  if (!debugEndpointsEnabled()) return notFound();
  return json(inspectUsersTable());
});
