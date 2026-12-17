/**
 * scripts/etl-views.ts — source of truth for view_events → rollup ETL.
 *
 * Usage:
 *   npm run etl:views:ts
 *   npm run etl:views:ts -- --rebuild
 *
 * Optional interval in dev: ETL_INTERVAL_MS=60000 npm run etl:views:ts -- --watch
 */
import { getDb, closeDb } from "../lib/db";
import { runViewsEtl } from "../lib/etl-views";
import { beginPipelineRun, finishPipelineRun } from "../lib/pipeline-runs";

function parseArgs(argv: string[]) {
  const rebuild = argv.includes("--rebuild") || argv.includes("--backfill");
  const watch = argv.includes("--watch");
  return { rebuild, watch };
}

function once(rebuild: boolean) {
  const db = getDb();
  const handle = beginPipelineRun(db, {
    job_name: "etl_views",
    asset_key: "views_etl",
    meta: { rebuild, source: "typescript" },
  });
  try {
    const result = runViewsEtl(db, { rebuild });
    finishPipelineRun(db, handle, {
      status: "success",
      rows_in: result.processed_events,
      rows_out: result.dirty_posts,
      freshness_watermark: result.watermark_at,
      meta: { ...result },
    });
    console.log(JSON.stringify({ ok: true, run_id: handle.id, ...result }, null, 2));
    return result;
  } catch (err) {
    finishPipelineRun(db, handle, {
      status: "failed",
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

const { rebuild, watch } = parseArgs(process.argv.slice(2));
const intervalMs = Number(process.env.ETL_INTERVAL_MS || 0);

try {
  once(rebuild);
  if (watch || intervalMs > 0) {
    const ms = intervalMs > 0 ? intervalMs : 60_000;
    console.log(`etl:views watching every ${ms}ms (Ctrl+C to stop)`);
    setInterval(() => {
      try {
        once(false);
      } catch (err) {
        console.error(err);
      }
    }, ms);
  } else {
    closeDb();
  }
} catch (err) {
  console.error(err);
  closeDb();
  process.exit(1);
}
