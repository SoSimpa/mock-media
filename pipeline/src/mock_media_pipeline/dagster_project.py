"""Shared Dagster project helpers: paths, partitions, retries, dbt project."""

from __future__ import annotations

import os
from datetime import timedelta
from pathlib import Path

from dagster import DailyPartitionsDefinition, FreshnessPolicy, RetryPolicy
from dagster_dbt import DbtProject

from mock_media_pipeline.warehouse import repo_root


def project_root() -> Path:
    return repo_root()


def dbt_project_dir() -> Path:
    return project_root() / "dbt"


def ensure_dbt_manifest(project: DbtProject | None = None) -> DbtProject:
    """Return a DbtProject with a parseable manifest (dev prepare or dbt parse)."""
    proj = project or DbtProject(
        project_dir=dbt_project_dir(),
        profiles_dir=dbt_project_dir(),
    )
    proj.prepare_if_dev()
    if not proj.manifest_path.exists():
        # Tests / non-dev CLI: parse once so Definitions can load.
        from dagster_dbt import DbtCliResource

        cli = DbtCliResource(project_dir=proj)
        cli.cli(["deps"], raise_on_error=True).wait()
        cli.cli(["parse"], raise_on_error=True).wait()
    return proj


DAILY_PARTITIONS = DailyPartitionsDefinition(start_date="2024-01-01", end_offset=1)

DEFAULT_RETRY = RetryPolicy(max_retries=2, delay=10)

# Cheap freshness signal for the teaching UI (fail if no materialization ~1.5d).
DEFAULT_FRESHNESS = FreshnessPolicy.time_window(fail_window=timedelta(hours=36))

GROUP_ETL = "etl"
GROUP_DQ = "dq"
GROUP_DBT = "dbt"
GROUP_EXPORT = "export"


def sqlite_path() -> Path:
    env = os.environ.get("DATABASE_PATH")
    if env:
        return Path(env)
    return project_root() / "data" / "app.db"
