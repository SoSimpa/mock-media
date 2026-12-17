"""CLI entry points wired from pyproject scripts and npm wrappers."""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

from mock_media_pipeline.db import connect, default_db_path
from mock_media_pipeline.dq_views import run_views_dq
from mock_media_pipeline.etl_interest import rebuild_user_interests, sync_engagement_stats
from mock_media_pipeline.etl_views import run_views_etl
from mock_media_pipeline.pipeline_runs import begin_run, finish_run
from mock_media_pipeline.warehouse import build_warehouse


def etl_views_main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="mm-etl-views")
    parser.add_argument("--rebuild", "--backfill", action="store_true", dest="rebuild")
    parser.add_argument("--watch", action="store_true")
    parser.add_argument("--db", type=Path, default=None)
    args = parser.parse_args(argv)

    def once(rebuild: bool) -> None:
        conn = connect(args.db)
        handle = begin_run(
            conn,
            job_name="etl_views",
            asset_key="views_etl",
            meta={"rebuild": rebuild},
        )
        try:
            result = run_views_etl(conn, rebuild=rebuild)
            conn.commit()
            finish_run(
                conn,
                handle,
                status="success",
                rows_in=result.processed_events,
                rows_out=result.dirty_posts,
                freshness_watermark=result.watermark_at,
                meta=result.as_dict(),
            )
            print(json.dumps({"ok": True, "run_id": handle.id, **result.as_dict()}, indent=2))
        except Exception as err:
            finish_run(conn, handle, status="failed", error=f"{type(err).__name__}: {err}")
            raise
        finally:
            conn.close()

    once(args.rebuild)
    interval_ms = int(__import__("os").environ.get("ETL_INTERVAL_MS") or 0)
    if args.watch or interval_ms > 0:
        ms = interval_ms if interval_ms > 0 else 60_000
        print(f"etl:views watching every {ms}ms (Ctrl+C to stop)", file=sys.stderr)
        while True:
            time.sleep(ms / 1000)
            try:
                once(False)
            except Exception as err:  # noqa: BLE001 — CLI watch loop
                print(err, file=sys.stderr)


def dq_views_main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="mm-dq-views")
    parser.add_argument("--db", type=Path, default=None)
    args = parser.parse_args(argv)
    conn = connect(args.db)
    handle = begin_run(conn, job_name="dq_views", asset_key="views_dq")
    try:
        result = run_views_dq(conn)
        finish_run(
            conn,
            handle,
            status="success" if result.ok else "failed",
            rows_out=len(result.failures),
            error=None
            if result.ok
            else "; ".join(f"{f.check}:{f.count}" for f in result.failures),
            meta=result.as_dict(),
        )
    except Exception as err:
        finish_run(conn, handle, status="failed", error=f"{type(err).__name__}: {err}")
        raise
    finally:
        conn.close()
    print(json.dumps(result.as_dict(), indent=2))
    if not result.ok:
        print(
            "DQ FAILED — see failures above. Re-run: npm run etl:views -- --rebuild",
            file=sys.stderr,
        )
        raise SystemExit(1)
    print("DQ OK")


def etl_interest_main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="mm-etl-interest")
    parser.add_argument("--db", type=Path, default=None)
    parser.add_argument("--user-id", type=int, default=None)
    args = parser.parse_args(argv)
    path = args.db or default_db_path()
    conn = connect(path)
    handle = begin_run(conn, job_name="etl_interest", asset_key="interest_etl")
    try:
        synced = sync_engagement_stats(conn)
        result = rebuild_user_interests(conn, args.user_id)
        conn.commit()
        finish_run(
            conn,
            handle,
            status="success",
            rows_in=synced,
            rows_out=result.rows,
            meta={"users": result.users, "rows": result.rows, "engagement_rows": synced},
        )
    except Exception as err:
        finish_run(conn, handle, status="failed", error=f"{type(err).__name__}: {err}")
        raise
    finally:
        conn.close()
    print(f"etl:interest → {path}")
    print(f"  engagement rows touched≈{synced}")
    print(f"  user_interest users={result.users} rows={result.rows}")


def warehouse_main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="mm-warehouse")
    parser.add_argument("--full-rebuild", "--rebuild", action="store_true", dest="full_rebuild")
    parser.add_argument(
        "--partition-date",
        type=str,
        default=None,
        help="YYYY-MM-DD — rebuild only this day in incremental facts (delete+insert)",
    )
    parser.add_argument("--db", type=Path, default=None)
    parser.add_argument("--skip-tests", action="store_true")
    args = parser.parse_args(argv)
    sqlite = args.db or default_db_path()
    conn = connect(sqlite)
    handle = begin_run(
        conn,
        job_name="dbt_warehouse",
        asset_key="dbt",
        meta={"full_rebuild": args.full_rebuild, "partition_date": args.partition_date},
    )
    try:
        try:
            result = build_warehouse(
                sqlite_path=args.db,
                full_rebuild=args.full_rebuild,
                skip_tests=args.skip_tests,
                partition_date=args.partition_date,
            )
        except Exception as err:
            finish_run(conn, handle, status="failed", error=f"{type(err).__name__}: {err}")
            print(err, file=sys.stderr)
            print(
                "\nIf DuckDB/dbt fails on your platform, see docs/warehouse.md.",
                file=sys.stderr,
            )
            raise SystemExit(1) from err
        rows_out = sum(result.rows.values()) if result.rows else 0
        failed = [c for c in result.reconciliation if not c["ok"]]
        finish_run(
            conn,
            handle,
            status="failed" if failed else "success",
            rows_out=rows_out,
            error=None if not failed else f"reconciliation failed: {failed}",
            meta=result.as_dict(),
        )
    finally:
        conn.close()
    print(json.dumps(result.as_dict(), indent=2))
    if failed:
        print("Reconciliation FAILED", failed, file=sys.stderr)
        raise SystemExit(1)


if __name__ == "__main__":
    warehouse_main()
