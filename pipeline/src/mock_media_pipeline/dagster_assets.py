"""Software-defined assets: views ETL + blocking DQ asset check."""

from typing import Any

from dagster import AssetCheckResult, BackfillPolicy, MaterializeResult, asset, asset_check

from mock_media_pipeline.dagster_project import (
    DAILY_PARTITIONS,
    DEFAULT_FRESHNESS,
    DEFAULT_RETRY,
    GROUP_ETL,
    sqlite_path,
)
from mock_media_pipeline.db import connect
from mock_media_pipeline.dq_views import run_views_dq
from mock_media_pipeline.etl_views import run_views_etl


@asset(
    key="views_etl",
    partitions_def=DAILY_PARTITIONS,
    group_name=GROUP_ETL,
    retry_policy=DEFAULT_RETRY,
    freshness_policy=DEFAULT_FRESHNESS,
    backfill_policy=BackfillPolicy.single_run(),
    kinds={"python", "sqlite"},
    description=(
        "Incremental view_events → post_stats_daily / post_stats_lifetime "
        "(watermark on ingested_at, event_id). Partition key is for backfills; "
        "the ETL itself remains watermark-driven."
    ),
)
def views_etl(context) -> MaterializeResult:
    partition = context.partition_key
    path = sqlite_path()
    conn = connect(path)
    try:
        result = run_views_etl(conn, rebuild=False)
        conn.commit()
    finally:
        conn.close()
    meta: dict[str, Any] = {"partition": partition, "db": str(path), **result.as_dict()}
    context.log.info("views_etl partition=%s processed=%s", partition, result.processed_events)
    return MaterializeResult(metadata={k: (v if v is not None else "") for k, v in meta.items()})


@asset_check(asset=views_etl, name="views_dq", blocking=True)
def views_dq_check(context) -> AssetCheckResult:
    """Blocking DQ gate before dbt (same checks as mm-dq-views)."""
    path = sqlite_path()
    conn = connect(path)
    try:
        result = run_views_dq(conn)
    finally:
        conn.close()
    details = {
        "ok": result.ok,
        "failure_count": len(result.failures),
        "checked_at": result.checked_at,
        "failures": "; ".join(f"{f.check}:{f.count}" for f in result.failures) or "none",
    }
    if not result.ok:
        context.log.error("views_dq failed: %s", details["failures"])
    return AssetCheckResult(
        passed=result.ok,
        metadata=details,
        description="SQLite view analytics data-quality checks",
    )
