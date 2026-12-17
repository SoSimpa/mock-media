"""
Orchestration hooks (stub for PR B — Dagster).

PR A ships Python ETL + dbt only. Asset graphs, schedules, retries, and the
local Dagster UI land in a follow-up PR. Keep this module as the import surface
so later assets can wrap:

  run_views_etl → assert_views_dq → build_warehouse → rebuild_user_interests
"""

from __future__ import annotations

from typing import Any

# Intentional no-op placeholders — Dagster Definitions live in PR B.
PIPELINE_STEPS = (
    "etl_views",
    "dq_views",
    "dbt_warehouse",
    "etl_interest",
    "export_parquet",
)


def describe_pipeline() -> dict[str, Any]:
    return {
        "status": "stub",
        "message": "Dagster orchestration deferred to PR B",
        "steps": list(PIPELINE_STEPS),
    }
