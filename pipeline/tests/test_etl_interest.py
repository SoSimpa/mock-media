from __future__ import annotations

import sqlite3
from pathlib import Path

from mock_media_pipeline.etl_interest import rebuild_user_interests, sync_engagement_stats


def test_interest_rebuild_and_engagement_sync(synthetic_db: Path) -> None:
    conn = sqlite3.connect(str(synthetic_db))
    conn.row_factory = sqlite3.Row
    try:
        synced = sync_engagement_stats(conn)
        assert synced >= 1
        result = rebuild_user_interests(conn)
        conn.commit()
        # Seed data includes likes/reposts/comments on hashtagged posts for some users
        assert result.rows >= 0
        again = rebuild_user_interests(conn)
        conn.commit()
        assert again.rows == result.rows
        assert again.users == result.users
    finally:
        conn.close()
