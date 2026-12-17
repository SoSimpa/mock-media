/**
 * scripts/dq-views.ts — fail loudly if view analytics data quality is bad.
 *
 * Usage: npm run dq:views
 */
import { getDb, closeDb } from "../lib/db";
import { runViewsDq } from "../lib/dq-views";

const db = getDb();
const result = runViewsDq(db);
closeDb();

console.log(JSON.stringify(result, null, 2));
if (!result.ok) {
  console.error("DQ FAILED — see failures above. Re-run: npm run etl:views -- --rebuild");
  process.exit(1);
}
console.log("DQ OK");
