/**
 * scripts/dq-views.ts — fail loudly if view analytics data quality is bad.
 *
 * Usage: npm run dq:views:ts
 */
import { getDb, closeDb } from "../lib/db";
import { runViewsDq } from "../lib/dq-views";
import { beginPipelineRun, finishPipelineRun } from "../lib/pipeline-runs";

const db = getDb();
const handle = beginPipelineRun(db, { job_name: "dq_views", asset_key: "views_dq", meta: { source: "typescript" } });
let result: ReturnType<typeof runViewsDq>;
try {
  result = runViewsDq(db);
  finishPipelineRun(db, handle, {
    status: result.ok ? "success" : "failed",
    rows_out: result.failures.length,
    error: result.ok ? null : result.failures.map((f) => `${f.check}:${f.count}`).join("; "),
    meta: { ...result },
  });
} catch (err) {
  finishPipelineRun(db, handle, {
    status: "failed",
    error: err instanceof Error ? err.message : String(err),
  });
  closeDb();
  throw err;
}
closeDb();

console.log(JSON.stringify(result, null, 2));
if (!result.ok) {
  console.error("DQ FAILED — see failures above. Re-run: npm run etl:views -- --rebuild");
  process.exit(1);
}
console.log("DQ OK");
