"""Tests for pipeline_runs observability recorder."""

from __future__ import annotations

import sqlite3

from mock_media_pipeline.pipeline_runs import (
    begin_run,
    ensure_pipeline_runs_table,
    finish_run,
    track_run,
)


def _conn(tmp_path) -> sqlite3.Connection:
    path = tmp_path / "obs.db"
    conn = sqlite3.connect(str(path))
    conn.row_factory = sqlite3.Row
    ensure_pipeline_runs_table(conn)
    return conn


def test_begin_finish_success(tmp_path):
    conn = _conn(tmp_path)
    handle = begin_run(conn, job_name="etl_views", asset_key="views_etl", meta={"k": 1})
    finish_run(
        conn,
        handle,
        status="success",
        rows_in=10,
        rows_out=2,
        freshness_watermark="2026-12-17T08:00:00.000Z",
    )
    row = conn.execute("SELECT * FROM pipeline_runs WHERE id = ?", (handle.id,)).fetchone()
    assert row["status"] == "success"
    assert row["rows_in"] == 10
    assert row["rows_out"] == 2
    assert row["freshness_watermark"].startswith("2026-12-17")
    assert row["duration_ms"] is not None and row["duration_ms"] >= 0
    assert row["ended_at"] is not None
    conn.close()


def test_track_run_marks_failed(tmp_path):
    conn = _conn(tmp_path)
    try:
        with track_run(conn, job_name="dq_views", asset_key="views_dq") as handle:
            raise RuntimeError("boom")
    except RuntimeError:
        pass
    row = conn.execute("SELECT * FROM pipeline_runs WHERE id = ?", (handle.id,)).fetchone()
    assert row["status"] == "failed"
    assert "boom" in (row["error"] or "")
    conn.close()
