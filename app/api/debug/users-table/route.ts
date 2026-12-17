import { connection } from "next/server";
import { debugEndpointsEnabled } from "@/lib/auth";
import { inspectOwnUserRow, inspectUsersTable, usersTableUnavailableTrace } from "@/lib/db";
import { getViewer, json, notFound, route } from "@/app/api/_lib/http";

/**
 * Educational users-table view.
 * - Always 404 in production.
 * - DEBUG_ENDPOINTS=1 (non-production): full table with password_hash.
 * - Otherwise logged-in (non-production): own row only.
 * - Otherwise: empty result with a note about the flag / login.
 */
export const GET = route(async (req: Request) => {
  await connection();
  if (process.env.NODE_ENV === "production") return notFound();

  if (debugEndpointsEnabled()) {
    return json(inspectUsersTable());
  }

  const viewer = await getViewer(req);
  if (viewer) {
    return json(inspectOwnUserRow(viewer.id));
  }

  return json(usersTableUnavailableTrace());
});
