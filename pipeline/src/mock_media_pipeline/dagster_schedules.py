"""Daily schedule + cheap views-lag sensor."""

from datetime import datetime
from zoneinfo import ZoneInfo

from dagster import (
    AssetSelection,
    DefaultScheduleStatus,
    DefaultSensorStatus,
    RunRequest,
    SkipReason,
    define_asset_job,
    schedule,
    sensor,
)

from mock_media_pipeline.dagster_assets import views_dq_check, views_etl
from mock_media_pipeline.dagster_dbt_assets import mock_media_dbt_assets
from mock_media_pipeline.dagster_downstream import interest_etl, parquet_export
from mock_media_pipeline.dagster_project import sqlite_path
from mock_media_pipeline.db import connect
from mock_media_pipeline.etl_views import get_watermark

ET = ZoneInfo("America/Detroit")

PIPELINE_ASSETS = [
    views_etl,
    mock_media_dbt_assets,
    interest_etl,
    parquet_export,
]

mock_media_daily_job = define_asset_job(
    name="mock_media_daily",
    selection=AssetSelection.assets(*PIPELINE_ASSETS),
    description="views ETL → DQ check → dbt → interest ETL → Parquet",
)


@schedule(
    job=mock_media_daily_job,
    cron_schedule="0 6 * * *",
    execution_timezone="America/Detroit",
    default_status=DefaultScheduleStatus.RUNNING,
)
def mock_media_daily_schedule(context):
    """Run the full asset graph once per day at 06:00 America/Detroit."""
    partition_key = context.scheduled_execution_time.astimezone(ET).date().isoformat()
    return RunRequest(
        run_key=f"daily-{partition_key}",
        partition_key=partition_key,
        tags={"pipeline": "mock_media", "trigger": "schedule"},
    )


@sensor(
    job=mock_media_daily_job,
    minimum_interval_seconds=300,
    default_status=DefaultSensorStatus.STOPPED,
    description=(
        "Cheap lag sensor: if SQLite view_events are ahead of the views watermark, "
        "request today's partition. Stopped by default — enable in the UI for demos."
    ),
)
def views_lag_sensor(context):
    path = sqlite_path()
    if not path.exists():
        return SkipReason(f"SQLite DB missing: {path}")

    conn = connect(path)
    try:
        watermark = get_watermark(conn)
        row = conn.execute(
            "SELECT MAX(ingested_at) AS max_at, COUNT(*) AS n FROM view_events"
        ).fetchone()
    finally:
        conn.close()

    max_at = row["max_at"] if row else None
    n = int(row["n"] or 0) if row else 0
    if n == 0 or max_at is None:
        return SkipReason("No view_events yet")

    wm_at = (watermark or {}).get("watermark_at")
    if wm_at is not None and max_at <= wm_at:
        return SkipReason(f"Watermark current ({wm_at})")

    partition_key = datetime.now(ET).date().isoformat()
    run_key = f"lag-{partition_key}-{max_at}"
    if context.cursor == run_key:
        return SkipReason("Already requested for this lag cursor")
    context.update_cursor(run_key)
    return RunRequest(
        run_key=run_key,
        partition_key=partition_key,
        tags={"pipeline": "mock_media", "trigger": "views_lag_sensor"},
    )


ALL_SCHEDULES = [mock_media_daily_schedule]
ALL_SENSORS = [views_lag_sensor]
ALL_JOBS = [mock_media_daily_job]
ALL_CHECKS = [views_dq_check]
