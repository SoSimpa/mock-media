from __future__ import annotations

import sqlite3
from pathlib import Path

from mock_media_pipeline.dq_views import run_views_dq
from mock_media_pipeline.etl_views import run_views_etl


def test_dq_passes_after_etl(synthetic_db: Path) -> None:
    conn = sqlite3.connect(str(synthetic_db))
    conn.row_factory = sqlite3.Row
    try:
        run_views_etl(conn, rebuild=True)
        conn.commit()
        result = run_views_dq(conn)
        assert result.ok is True
        assert result.failures == []
    finally:
        conn.close()


def test_dq_detects_rollup_drift(synthetic_db: Path) -> None:
    conn = sqlite3.connect(str(synthetic_db))
    conn.row_factory = sqlite3.Row
    try:
        run_views_etl(conn, rebuild=True)
        conn.execute(
            "UPDATE post_stats_lifetime SET views = views + 99 WHERE post_id = 1"
        )
        conn.commit()
        result = run_views_dq(conn)
        assert result.ok is False
        assert any(f.check == "rollup_vs_raw_lifetime" for f in result.failures)
    finally:
        conn.close()
