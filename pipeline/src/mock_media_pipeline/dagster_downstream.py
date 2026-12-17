"""Downstream assets after dbt: interest ETL → Parquet export."""

from typing import Any

from dagster import BackfillPolicy, MaterializeResult, asset

from mock_media_pipeline.dagster_dbt_assets import mock_media_dbt_assets
from mock_media_pipeline.dagster_project import (
    DAILY_PARTITIONS,
    DEFAULT_FRESHNESS,
    DEFAULT_RETRY,
    GROUP_ETL,
    GROUP_EXPORT,
    sqlite_path,
)
from mock_media_pipeline.db import connect
from mock_media_pipeline.etl_interest import rebuild_user_interests, sync_engagement_stats
from mock_media_pipeline.pipeline_runs import begin_run, finish_run
from mock_media_pipeline.warehouse import (
    PARQUET_TABLES,
    export_parquet,
    reconcile,
    warehouse_paths,
)


@asset(
    key="interest_etl",
    deps=[mock_media_dbt_assets],
    partitions_def=DAILY_PARTITIONS,
    group_name=GROUP_ETL,
    retry_policy=DEFAULT_RETRY,
    freshness_policy=DEFAULT_FRESHNESS,
    backfill_policy=BackfillPolicy.single_run(),
    kinds={"python", "sqlite"},
    description=(
        "Rebuild user_interest + engagement counters on post_stats_lifetime. "
        "Runs after dbt in the asset graph (teaching order)."
    ),
)
def interest_etl(context) -> MaterializeResult:
    partition = context.partition_key
    path = sqlite_path()
    conn = connect(path)
    handle = begin_run(
        conn,
        job_name="etl_interest",
        asset_key="interest_etl",
        meta={"partition": partition, "source": "dagster"},
    )
    try:
        synced = sync_engagement_stats(conn)
        result = rebuild_user_interests(conn)
        conn.commit()
        finish_run(
            conn,
            handle,
            status="success",
            rows_in=synced,
            rows_out=result.rows,
            meta={
                "partition": partition,
                "engagement_rows": synced,
                "users": result.users,
                "interest_rows": result.rows,
            },
        )
    except Exception as err:
        finish_run(conn, handle, status="failed", error=f"{type(err).__name__}: {err}")
        raise
    finally:
        conn.close()
    meta = {
        "partition": partition,
        "engagement_rows": synced,
        "users": result.users,
        "interest_rows": result.rows,
        "run_id": handle.id,
    }
    context.log.info(
        "interest_etl partition=%s users=%s rows=%s", partition, result.users, result.rows
    )
    return MaterializeResult(metadata=meta)


@asset(
    key="parquet_export",
    deps=[interest_etl],
    partitions_def=DAILY_PARTITIONS,
    group_name=GROUP_EXPORT,
    retry_policy=DEFAULT_RETRY,
    freshness_policy=DEFAULT_FRESHNESS,
    backfill_policy=BackfillPolicy.single_run(),
    kinds={"python", "duckdb", "parquet"},
    description="Export dbt marts from DuckDB to warehouse/out/*.parquet and reconcile vs SQLite.",
)
def parquet_export(context) -> MaterializeResult:
    partition = context.partition_key
    paths = warehouse_paths()
    duck = paths["db"]
    path = sqlite_path()
    conn = connect(path)
    handle = begin_run(
        conn,
        job_name="export_parquet",
        asset_key="parquet_export",
        meta={"partition": partition, "source": "dagster"},
    )
    try:
        if not duck.exists():
            raise FileNotFoundError(
                f"DuckDB warehouse missing: {duck} — materialize dbt assets first"
            )
        rows = export_parquet(duck, paths["out"])
        reconciliation = reconcile(path, rows)
        failed = [c for c in reconciliation if not c["ok"]]
        if failed:
            raise RuntimeError(f"Parquet reconciliation failed: {failed}")
        finish_run(
            conn,
            handle,
            status="success",
            rows_out=sum(rows.values()) if rows else 0,
            meta={"partition": partition, "rows": rows},
        )
    except Exception as err:
        finish_run(conn, handle, status="failed", error=f"{type(err).__name__}: {err}")
        raise
    finally:
        conn.close()
    meta: dict[str, Any] = {
        "partition": partition,
        "parquet_dir": str(paths["out"]),
        "tables": ", ".join(PARQUET_TABLES),
        "run_id": handle.id,
        **{f"rows_{k}": v for k, v in rows.items()},
    }
    context.log.info("parquet_export partition=%s tables=%s", partition, len(rows))
    return MaterializeResult(metadata=meta)
