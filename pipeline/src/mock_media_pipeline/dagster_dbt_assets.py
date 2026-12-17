"""dagster-dbt assets for the mock_media dbt-duckdb project."""

import json
import os
from collections.abc import Mapping
from typing import Any

from dagster import AssetKey, BackfillPolicy, Config
from dagster_dbt import (
    DagsterDbtTranslator,
    DagsterDbtTranslatorSettings,
    DbtCliResource,
    dbt_assets,
)

from mock_media_pipeline.dagster_project import (
    DAILY_PARTITIONS,
    DEFAULT_RETRY,
    GROUP_DBT,
    ensure_dbt_manifest,
    sqlite_path,
)
from mock_media_pipeline.db import connect
from mock_media_pipeline.pipeline_runs import begin_run, finish_run
from mock_media_pipeline.warehouse import warehouse_paths

dbt_project = ensure_dbt_manifest()

_TRANSLATOR_SETTINGS = DagsterDbtTranslatorSettings(enable_duplicate_source_asset_keys=True)


class MockMediaDbtTranslator(DagsterDbtTranslator):
    """Map dbt oltp sources onto the views_etl asset so the graph is linear."""

    def __init__(self) -> None:
        super().__init__(settings=_TRANSLATOR_SETTINGS)

    def get_asset_key(self, dbt_resource_props: Mapping[str, Any]) -> AssetKey:
        if dbt_resource_props.get("resource_type") == "source":
            return AssetKey("views_etl")
        return super().get_asset_key(dbt_resource_props)

    def get_group_name(self, dbt_resource_props: Mapping[str, Any]) -> str | None:
        if dbt_resource_props.get("resource_type") == "source":
            return None
        return GROUP_DBT


class DbtBuildConfig(Config):
    """Op config — ``full_refresh`` is the only path that passes ``dbt --full-refresh``."""

    full_refresh: bool = False


@dbt_assets(
    manifest=dbt_project.manifest_path,
    project=dbt_project,
    partitions_def=DAILY_PARTITIONS,
    dagster_dbt_translator=MockMediaDbtTranslator(),
    backfill_policy=BackfillPolicy.single_run(),
    retry_policy=DEFAULT_RETRY,
)
def mock_media_dbt_assets(context, config: DbtBuildConfig, dbt: DbtCliResource):
    """Run ``dbt build`` incrementally for the partition (delete+insert)."""
    sqlite = sqlite_path()
    duck = warehouse_paths()["db"]
    duck.parent.mkdir(parents=True, exist_ok=True)
    os.environ["MOCK_MEDIA_SQLITE"] = str(sqlite.resolve())
    os.environ["MOCK_MEDIA_DUCKDB"] = str(duck.resolve())
    os.environ["DBT_PROFILES_DIR"] = str(dbt_project.project_dir)

    args = ["build"]
    if config.full_refresh:
        args.append("--full-refresh")
        context.log.info("dbt full_refresh=true (explicit rebuild)")
    else:
        partition = context.partition_key
        args.extend(["--vars", json.dumps({"partition_date": partition})])
        context.log.info("dbt incremental partition_date=%s", partition)

    conn = connect(sqlite)
    handle = begin_run(
        conn,
        job_name="dbt_warehouse",
        asset_key="dbt",
        meta={
            "partition": getattr(context, "partition_key", None),
            "full_refresh": config.full_refresh,
            "source": "dagster",
        },
    )
    try:
        yield from dbt.cli(args, context=context).stream()
        finish_run(
            conn,
            handle,
            status="success",
            meta={"args": args, "partition": getattr(context, "partition_key", None)},
        )
    except Exception as err:
        finish_run(conn, handle, status="failed", error=f"{type(err).__name__}: {err}")
        raise
    finally:
        conn.close()
