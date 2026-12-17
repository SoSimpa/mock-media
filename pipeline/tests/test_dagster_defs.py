"""Tests for Dagster job / asset definitions (load + graph shape)."""

from __future__ import annotations

from datetime import UTC, datetime

from dagster import AssetKey, DagsterInstance, build_schedule_context, validate_run_config

from mock_media_pipeline.orchestration import describe_pipeline, load_definitions


def test_describe_pipeline_is_dagster() -> None:
    info = describe_pipeline()
    assert info["status"] == "dagster"
    assert info["job"] == "mock_media_daily"
    assert "etl_views" in info["steps"]
    assert info["ui"] == "npm run dagster:dev"


def test_definitions_load() -> None:
    defs = load_definitions()
    assert defs is not None
    repo = defs.get_repository_def()
    assert "mock_media_daily" in repo.job_names
    assert "mock_media_daily_schedule" in {s.name for s in repo.schedule_defs}
    sensor_names = {s.name for s in repo.sensor_defs}
    assert "views_lag_sensor" in sensor_names


def test_asset_graph_order() -> None:
    defs = load_definitions()
    graph = defs.resolve_asset_graph()
    keys = {k.to_user_string() for k in graph.get_all_asset_keys()}

    assert "views_etl" in keys
    assert "interest_etl" in keys
    assert "parquet_export" in keys
    assert any("fact_" in k or "dim_" in k or "stg_" in k for k in keys)

    views = AssetKey("views_etl")
    interest = AssetKey("interest_etl")
    parquet = AssetKey("parquet_export")

    interest_deps = graph.get(interest).parent_keys
    assert interest_deps  # has upstream dbt models
    assert views not in interest_deps  # views → dbt → interest (not direct)

    parquet_parents = graph.get(parquet).parent_keys
    assert interest in parquet_parents

    dbt_children = [
        k
        for k in graph.get_all_asset_keys()
        if views in graph.get(k).parent_keys and k not in {views, interest, parquet}
    ]
    assert dbt_children, "expected dbt assets to depend on views_etl"


def test_views_dq_check_registered() -> None:
    defs = load_definitions()
    names = {ck.name for ck in defs.resolve_asset_graph().asset_check_keys}
    assert "views_dq" in names


def test_daily_schedule_emits_partition() -> None:
    defs = load_definitions()
    schedule = defs.get_schedule_def("mock_media_daily_schedule")
    with DagsterInstance.ephemeral() as instance:
        ctx = build_schedule_context(
            instance=instance,
            repository_def=defs.get_repository_def(),
            scheduled_execution_time=datetime(2026, 12, 17, 11, 0, 0, tzinfo=UTC),
        )
        result = schedule.evaluate_tick(ctx)
    assert len(result.run_requests) == 1
    # 11:00 UTC = 06:00 America/Detroit on that date
    assert result.run_requests[0].partition_key == "2026-12-17"


def test_job_config_validates() -> None:
    defs = load_definitions()
    job = defs.resolve_job_def("mock_media_daily")
    validate_run_config(job, {})


def test_instance_resolves_defs() -> None:
    """Smoke: Definitions resolve against an ephemeral Dagster instance."""
    defs = load_definitions()
    with DagsterInstance.ephemeral() as instance:
        assert instance is not None
        assert defs.resolve_job_def("mock_media_daily").name == "mock_media_daily"
