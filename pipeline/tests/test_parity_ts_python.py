"""
Parity: TypeScript lib/etl-views.ts vs Python run_views_etl on identical synthetic data.
"""

from __future__ import annotations

import json
import os
import shutil
import sqlite3
import subprocess
from pathlib import Path

import pytest

from mock_media_pipeline.etl_interest import rebuild_user_interests, sync_engagement_stats
from mock_media_pipeline.etl_views import run_views_etl

REPO = Path(__file__).resolve().parents[2]


def _table_rows(db: Path, sql: str) -> list[tuple]:
    conn = sqlite3.connect(str(db))
    try:
        return list(conn.execute(sql).fetchall())
    finally:
        conn.close()


def _run_ts_etl(db: Path, *, rebuild: bool = False) -> dict:
    env = os.environ.copy()
    env["DATABASE_PATH"] = str(db)
    tsx = REPO / "node_modules" / ".bin" / "tsx"
    runner = [str(tsx)] if tsx.exists() else ["npx", "--no-install", "tsx"]
    args = [*runner, "scripts/etl-views.ts"]
    if rebuild:
        args.append("--rebuild")
    proc = subprocess.run(
        args,
        cwd=str(REPO),
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"TS etl failed: {proc.stderr or proc.stdout}")
    # last JSON object in stdout
    text = proc.stdout.strip()
    start = text.find("{")
    return json.loads(text[start:])


def _run_ts_interest(db: Path) -> None:
    env = os.environ.copy()
    env["DATABASE_PATH"] = str(db)
    tsx = REPO / "node_modules" / ".bin" / "tsx"
    runner = [str(tsx)] if tsx.exists() else ["npx", "--no-install", "tsx"]
    proc = subprocess.run(
        [*runner, "scripts/etl-interest.ts"],
        cwd=str(REPO),
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"TS interest failed: {proc.stderr or proc.stdout}")


@pytest.mark.skipif(shutil.which("npx") is None, reason="Node/npx required for TS parity")
def test_views_etl_parity(twin_dbs: tuple[Path, Path]) -> None:
    py_db, ts_db = twin_dbs

    conn = sqlite3.connect(str(py_db))
    conn.row_factory = sqlite3.Row
    try:
        py_result = run_views_etl(conn, rebuild=True)
        conn.commit()
    finally:
        conn.close()

    ts_result = _run_ts_etl(ts_db, rebuild=True)
    assert py_result.processed_events == ts_result["processed_events"]
    assert py_result.dirty_posts == ts_result["dirty_posts"]
    assert py_result.dirty_days == ts_result["dirty_days"]

    daily_sql = """
      SELECT post_id, day, views, unique_viewers, total_dwell_ms,
             round(avg_dwell_ms, 10), p50_dwell_ms, p90_dwell_ms
      FROM post_stats_daily ORDER BY post_id, day
    """
    life_sql = """
      SELECT post_id, views, unique_viewers, total_dwell_ms,
             round(avg_dwell_ms, 10), p50_dwell_ms, p90_dwell_ms
      FROM post_stats_lifetime ORDER BY post_id
    """
    wm_sql = """
      SELECT pipeline, watermark_at, watermark_event_id
      FROM etl_watermarks WHERE pipeline = 'views'
    """
    assert _table_rows(py_db, daily_sql) == _table_rows(ts_db, daily_sql)
    assert _table_rows(py_db, life_sql) == _table_rows(ts_db, life_sql)
    assert _table_rows(py_db, wm_sql) == _table_rows(ts_db, wm_sql)

    # Incremental no-op parity
    conn = sqlite3.connect(str(py_db))
    try:
        noop = run_views_etl(conn, rebuild=False)
        conn.commit()
        assert noop.processed_events == 0
    finally:
        conn.close()
    ts_noop = _run_ts_etl(ts_db, rebuild=False)
    assert ts_noop["processed_events"] == 0


@pytest.mark.skipif(shutil.which("npx") is None, reason="Node/npx required for TS parity")
def test_interest_etl_parity(twin_dbs: tuple[Path, Path]) -> None:
    py_db, ts_db = twin_dbs

    conn = sqlite3.connect(str(py_db))
    conn.row_factory = sqlite3.Row
    try:
        sync_engagement_stats(conn)
        rebuild_user_interests(conn)
        conn.commit()
    finally:
        conn.close()

    _run_ts_interest(ts_db)

    interest_sql = """
      SELECT user_id, hashtag_id, round(score, 10)
      FROM user_interest ORDER BY user_id, hashtag_id
    """
    eng_sql = """
      SELECT post_id, likes, reposts, replies
      FROM post_stats_lifetime ORDER BY post_id
    """
    assert _table_rows(py_db, interest_sql) == _table_rows(ts_db, interest_sql)
    assert _table_rows(py_db, eng_sql) == _table_rows(ts_db, eng_sql)


def test_orchestration_describe_importable() -> None:
    from mock_media_pipeline.orchestration import describe_pipeline

    info = describe_pipeline()
    assert info["status"] == "dagster"
    assert "etl_views" in info["steps"]
    assert info["job"] == "mock_media_daily"
