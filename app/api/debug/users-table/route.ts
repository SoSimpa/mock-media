import { connection } from "next/server";
import { debugEndpointsEnabled } from "@/lib/auth";
import { inspectUsersTable } from "@/lib/db";
import { json, notFound, route } from "@/app/api/_lib/http";

/**
 * Educational, demo only. Enabled only when DEBUG_ENDPOINTS=1 and NODE_ENV !== "production".
 * connection() forces request-time evaluation so the env flag is read per request,
 * not frozen into a prerendered response at build time.
 */
export const GET = route(async () => {
  await connection();
  if (!debugEndpointsEnabled()) return notFound();
  return json(inspectUsersTable());
});
