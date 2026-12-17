"""Dagster Definitions entrypoint — `dagster dev -m mock_media_pipeline.definitions`."""

from __future__ import annotations

from dagster import Definitions
from dagster_dbt import DbtCliResource

from mock_media_pipeline.dagster_assets import views_dq_check, views_etl
from mock_media_pipeline.dagster_dbt_assets import dbt_project, mock_media_dbt_assets
from mock_media_pipeline.dagster_downstream import interest_etl, parquet_export
from mock_media_pipeline.dagster_schedules import (
    ALL_CHECKS,
    ALL_JOBS,
    ALL_SCHEDULES,
    ALL_SENSORS,
)

defs = Definitions(
    assets=[views_etl, mock_media_dbt_assets, interest_etl, parquet_export],
    asset_checks=ALL_CHECKS,
    jobs=ALL_JOBS,
    schedules=ALL_SCHEDULES,
    sensors=ALL_SENSORS,
    resources={
        "dbt": DbtCliResource(project_dir=dbt_project),
    },
)

__all__ = ["defs", "views_etl", "views_dq_check", "mock_media_dbt_assets"]
