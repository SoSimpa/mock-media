"""Incremental warehouse: idempotent same partition; new partition appends only."""

from __future__ import annotations

import sqlite3
from pathlib import Path

import duckdb
import pytest

from mock_media_pipeline.warehouse import build_warehouse

DAY1 = "2026-12-01"
DAY2 = "2026-12-02"
DAY3 = "2026-12-03"


def _count_views(duck: Path) -> int:
    con = duckdb.connect(str(duck))
    try:
        return int(con.execute("SELECT COUNT(*)::INTEGER FROM main.fact_post_views").fetchone()[0])
    finally:
        con.close()


def _count_views_on_day(duck: Path, day: str) -> int:
    con = duckdb.connect(str(duck))
    try:
        return int(
            con.execute(
                "SELECT COUNT(*)::INTEGER FROM main.fact_post_views "
                "WHERE CAST(started_at AS DATE) = CAST(? AS DATE)",
                [day],
            ).fetchone()[0]
        )
    finally:
        con.close()


def _dupes(duck: Path) -> int:
    con = duckdb.connect(str(duck))
    try:
        return int(
            con.execute(
                "SELECT COUNT(*)::INTEGER FROM ("
                "  SELECT event_id FROM main.fact_post_views "
                "  GROUP BY event_id HAVING COUNT(*) > 1"
                ")"
            ).fetchone()[0]
        )
    finally:
        con.close()


def _sqlite_view_count(db: Path, day: str | None = None) -> int:
    conn = sqlite3.connect(str(db))
    try:
        if day:
            return int(
                conn.execute(
                    "SELECT COUNT(*) FROM view_events WHERE substr(started_at, 1, 10) = ?",
                    (day,),
                ).fetchone()[0]
            )
        return int(conn.execute("SELECT COUNT(*) FROM view_events").fetchone()[0])
    finally:
        conn.close()


def _insert_day3_views(db: Path) -> int:
    """Append two new view_events on DAY3; return how many were inserted."""
    rows = [
        (
            "e_incr_day3_a_____",
            1,
            1,
            "sess_incr_day3_a",
            "feed",
            f"{DAY3}T10:00:00.000Z",
            1200,
            f"{DAY3}T10:00:01.000Z",
        ),
        (
            "e_incr_day3_b_____",
            2,
            2,
            "sess_incr_day3_b",
            "post",
            f"{DAY3}T12:00:00.000Z",
            2200,
            f"{DAY3}T12:00:01.000Z",
        ),
    ]
    conn = sqlite3.connect(str(db))
    try:
        conn.executemany(
            """
            INSERT INTO view_events
              (event_id, post_id, viewer_id, session_id, surface, started_at, dwell_ms, ingested_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            rows,
        )
        conn.commit()
    finally:
        conn.close()
    return len(rows)


@pytest.fixture
def warehouse_env(synthetic_db: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    wh = tmp_path / "warehouse"
    wh.mkdir()
    monkeypatch.setenv("WAREHOUSE_ROOT", str(wh))
    monkeypatch.setenv("MOCK_MEDIA_SQLITE", str(synthetic_db.resolve()))
    monkeypatch.setenv("MOCK_MEDIA_DUCKDB", str((wh / "mock_media.duckdb").resolve()))
    return synthetic_db, wh


def test_incremental_same_partition_idempotent(warehouse_env) -> None:
    db, _wh = warehouse_env
    day1_n = _sqlite_view_count(db, DAY1)
    assert day1_n > 0

    full = build_warehouse(sqlite_path=db, full_rebuild=True)
    assert full.full_rebuild is True
    assert all(c["ok"] for c in full.reconciliation)
    duck = Path(full.duckdb_path)
    total_after_full = _count_views(duck)

    first = build_warehouse(sqlite_path=db, partition_date=DAY1)
    assert _count_views(duck) == total_after_full
    assert _count_views_on_day(duck, DAY1) == day1_n
    assert _dupes(duck) == 0
    assert all(c["ok"] for c in first.reconciliation)

    second = build_warehouse(sqlite_path=db, partition_date=DAY1)
    assert _count_views(duck) == total_after_full
    assert _count_views_on_day(duck, DAY1) == day1_n
    assert _dupes(duck) == 0
    assert all(c["ok"] for c in second.reconciliation)


def test_new_partition_appends_only_new_rows(warehouse_env) -> None:
    db, _wh = warehouse_env

    full = build_warehouse(sqlite_path=db, full_rebuild=True)
    duck = Path(full.duckdb_path)
    before = _count_views(duck)
    assert before == _sqlite_view_count(db)
    assert _count_views_on_day(duck, DAY2) == _sqlite_view_count(db, DAY2)

    added = _insert_day3_views(db)
    assert added == 2
    assert _sqlite_view_count(db, DAY3) == added

    # Only the new partition is rebuilt/appended.
    result = build_warehouse(sqlite_path=db, partition_date=DAY3)
    assert _count_views(duck) == before + added
    assert _count_views_on_day(duck, DAY3) == added
    assert _count_views_on_day(duck, DAY1) == _sqlite_view_count(db, DAY1)
    assert _dupes(duck) == 0
    assert all(c["ok"] for c in result.reconciliation)


def test_full_vs_incremental_timings(warehouse_env) -> None:
    db, _wh = warehouse_env
    full = build_warehouse(sqlite_path=db, full_rebuild=True)
    incr = build_warehouse(sqlite_path=db, partition_date=DAY1)
    assert full.elapsed_ms > 0
    assert incr.elapsed_ms > 0
    # pytest -s shows these for the handoff report
    print(
        f"TIMINGS full_rebuild_ms={full.elapsed_ms} "
        f"incremental_partition_ms={incr.elapsed_ms}"
    )
