"""Shared Dagster project helpers: paths, partitions, retries, dbt project."""

from __future__ import annotations

import os
import sqlite3
import subprocess
from datetime import timedelta
from pathlib import Path

from dagster import DailyPartitionsDefinition, FreshnessPolicy, RetryPolicy
from dagster_dbt import DbtProject

from mock_media_pipeline.warehouse import repo_root, warehouse_paths


def project_root() -> Path:
    return repo_root()


def dbt_project_dir() -> Path:
    return project_root() / "dbt"


def ensure_dbt_manifest(project: DbtProject | None = None) -> DbtProject:
    """Return a DbtProject with a parseable manifest (dev prepare or dbt parse).

    dbt 1.10+ can write parse artifacts under hashed ``target/<hash>/`` when invoked
    via some Dagster CLI paths. We always ensure ``target/manifest.json`` exists by
    running ``dbt deps`` + ``dbt parse`` with attach env vars set.
    """
    proj = project or DbtProject(
        project_dir=dbt_project_dir(),
        profiles_dir=dbt_project_dir(),
    )
    proj.prepare_if_dev()
    if proj.manifest_path.exists():
        return proj

    sqlite = sqlite_path()
    duck = warehouse_paths()["db"]
    sqlite.parent.mkdir(parents=True, exist_ok=True)
    duck.parent.mkdir(parents=True, exist_ok=True)
    if not sqlite.exists():
        sqlite3.connect(str(sqlite)).close()

    env = os.environ.copy()
    env.setdefault("MOCK_MEDIA_SQLITE", str(sqlite.resolve()))
    env.setdefault("MOCK_MEDIA_DUCKDB", str(duck.resolve()))
    env.setdefault("DBT_PROFILES_DIR", str(proj.profiles_dir))

    dbt_dir = dbt_project_dir()
    for args in (["deps"], ["parse"]):
        subprocess.run(
            ["dbt", *args, "--project-dir", str(dbt_dir), "--profiles-dir", str(dbt_dir)],
            check=True,
            cwd=str(project_root() / "pipeline"),
            env=env,
        )

    if not proj.manifest_path.exists():
        raise FileNotFoundError(
            f"dbt parse did not produce {proj.manifest_path}; "
            "set MOCK_MEDIA_SQLITE / MOCK_MEDIA_DUCKDB and re-run."
        )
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
