/**
 * scripts/etl-views.ts — source of truth for view_events → rollup ETL.
 *
 * Usage:
 *   npm run etl:views
 *   npm run etl:views -- --rebuild
 *   npm run etl:views -- --backfill   (alias of --rebuild)
 *
 * Optional interval in dev: ETL_INTERVAL_MS=60000 npm run etl:views -- --watch
 */
import { getDb, closeDb } from "../lib/db";
import { runViewsEtl } from "../lib/etl-views";

function parseArgs(argv: string[]) {
  const rebuild = argv.includes("--rebuild") || argv.includes("--backfill");
  const watch = argv.includes("--watch");
  return { rebuild, watch };
}

function once(rebuild: boolean) {
  const db = getDb();
  const result = runViewsEtl(db, { rebuild });
  console.log(
    JSON.stringify(
      {
        ok: true,
        ...result,
      },
      null,
      2,
    ),
  );
  return result;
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
