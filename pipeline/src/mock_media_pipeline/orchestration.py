"""
Orchestration surface — Dagster software-defined assets (PR B).

Asset graph (daily partitions):

  views_etl → [asset check views_dq] → dbt models → interest_etl → parquet_export

Also: daily schedule (06:00 America/Detroit), retry policies, views lag sensor,
and Parquet freshness checks. Local UI: `npm run dagster:dev`.
"""

from __future__ import annotations

from typing import Any

PIPELINE_STEPS = (
    "etl_views",
    "dq_views",
    "dbt_warehouse",
    "etl_interest",
    "export_parquet",
)


def describe_pipeline() -> dict[str, Any]:
    return {
        "status": "dagster",
        "message": "Dagster orchestration: assets, daily schedule, retries, sensors",
        "steps": list(PIPELINE_STEPS),
        "definitions_module": "mock_media_pipeline.definitions",
        "job": "mock_media_daily",
        "ui": "npm run dagster:dev",
    }


def load_definitions():
    """Import Definitions (used by tests / tooling)."""
    from mock_media_pipeline.definitions import defs

    return defs
