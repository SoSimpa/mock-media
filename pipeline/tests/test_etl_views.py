from __future__ import annotations

import sqlite3
from pathlib import Path

from mock_media_pipeline.etl_views import aggregate_events, percentile, run_views_etl


def test_percentile_matches_js_semantics() -> None:
    assert percentile([], 50) is None
    assert percentile([1000], 50) == 1000
    assert percentile([1000, 3000], 50) == 1000
    assert percentile([1000, 3000], 90) == 3000
    assert percentile([1000, 2000, 3000, 4000], 50) == 2000


def test_aggregate_unique_viewers_by_user_or_session() -> None:
    rows = [
        {"viewer_id": 1, "session_id": "s1", "dwell_ms": 1000},
        {"viewer_id": 1, "session_id": "s2", "dwell_ms": 2000},
        {"viewer_id": None, "session_id": "anon1", "dwell_ms": 500},
        {"viewer_id": None, "session_id": "anon1", "dwell_ms": 500},
    ]
    agg = aggregate_events(rows)  # type: ignore[arg-type]
    assert agg["views"] == 4
    assert agg["unique_viewers"] == 2  # u:1 and s:anon1
    assert agg["total_dwell_ms"] == 4000
    assert agg["avg_dwell_ms"] == 1000.0


def test_etl_idempotent_and_rebuild(synthetic_db: Path) -> None:
    conn = sqlite3.connect(str(synthetic_db))
    conn.row_factory = sqlite3.Row
    try:
        first = run_views_etl(conn, rebuild=False)
        conn.commit()
        assert first.processed_events == 4
        assert first.dirty_posts == 2
        daily = conn.execute("SELECT COUNT(*) AS n FROM post_stats_daily").fetchone()["n"]
        assert daily == 2

        second = run_views_etl(conn, rebuild=False)
        conn.commit()
        assert second.processed_events == 0

        life = conn.execute(
            "SELECT views, unique_viewers, total_dwell_ms "
            "FROM post_stats_lifetime WHERE post_id = 1"
        ).fetchone()
        assert life["views"] == 2
        assert life["unique_viewers"] == 2
        assert life["total_dwell_ms"] == 4000

        rebuilt = run_views_etl(conn, rebuild=True)
        conn.commit()
        assert rebuilt.rebuilt is True
        assert rebuilt.processed_events == 4
        life2 = conn.execute(
            "SELECT views FROM post_stats_lifetime WHERE post_id = 1"
        ).fetchone()
        assert life2["views"] == 2
    finally:
        conn.close()
