/**
 * npm run warehouse:build [-- --full-rebuild]
 *
 * Reads SQLite (DATABASE_PATH), writes warehouse/mock_media.duckdb + warehouse/out/*.parquet.
 * Outputs are gitignored.
 */
import path from "node:path";
import { buildWarehouse } from "../lib/warehouse/build";

const fullRebuild = process.argv.includes("--full-rebuild") || process.argv.includes("--rebuild");
const sqlitePath = process.env.DATABASE_PATH ?? path.join(process.cwd(), "data", "app.db");

buildWarehouse({ sqlitePath, fullRebuild })
  .then((r) => {
    console.log(JSON.stringify(r, null, 2));
    const failed = r.reconciliation.filter((c) => !c.ok);
    if (failed.length) {
      console.error("Reconciliation FAILED", failed);
      process.exit(1);
    }
  })
  .catch((err) => {
    console.error(err);
    console.error(
      "\nIf DuckDB native bindings fail on your platform, see docs/warehouse.md (Parquet fallback notes).",
    );
    process.exit(1);
  });
