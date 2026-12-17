"""
Rebuild user_interest from engagement on tagged posts.
Parity target: lib/etl-interest.ts
"""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from typing import Any

from mock_media_pipeline import WEIGHT_COMMENT, WEIGHT_LIKE, WEIGHT_REPOST


@dataclass
class InterestEtlResult:
    users: int
    rows: int

    def as_dict(self) -> dict[str, Any]:
        return {"users": self.users, "rows": self.rows}


def rebuild_user_interests(
    conn: sqlite3.Connection, user_id: int | None = None
) -> InterestEtlResult:
    conn.row_factory = sqlite3.Row
    sql = """
        SELECT e.user_id, ph.hashtag_id,
          SUM(e.w) AS score
        FROM (
          SELECT l.user_id AS user_id, l.post_id AS post_id, ? AS w FROM likes l
          UNION ALL
          SELECT r.user_id, r.post_id, ? FROM reposts r
          UNION ALL
          SELECT c.author_id, c.post_id, ? FROM comments c
        ) e
        JOIN posts p ON p.id = e.post_id AND p.author_id <> e.user_id
        JOIN post_hashtags ph ON ph.post_id = e.post_id
    """
    params: list[Any] = [WEIGHT_LIKE, WEIGHT_REPOST, WEIGHT_COMMENT]
    if user_id is not None:
        sql += " WHERE e.user_id = ?"
        params.append(user_id)
    sql += """
        GROUP BY e.user_id, ph.hashtag_id
        HAVING SUM(e.w) > 0
    """

    users: set[int] = set()
    rows = 0
    scored = conn.execute(sql, params).fetchall()

    prev_isolation = conn.isolation_level
    conn.isolation_level = None
    try:
        conn.execute("BEGIN")
        if user_id is not None:
            conn.execute("DELETE FROM user_interest WHERE user_id = ?", (user_id,))
        else:
            conn.execute("DELETE FROM user_interest")

        for r in scored:
            conn.execute(
                """
                INSERT INTO user_interest (user_id, hashtag_id, score, updated_at)
                VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
                """,
                (r["user_id"], r["hashtag_id"], r["score"]),
            )
            users.add(int(r["user_id"]))
            rows += 1
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise
    finally:
        conn.isolation_level = prev_isolation

    return InterestEtlResult(users=len(users), rows=rows)


def sync_engagement_stats(conn: sqlite3.Connection, post_id: int | None = None) -> int:
    sql = """
        INSERT INTO post_stats_lifetime
          (post_id, views, unique_viewers, total_dwell_ms, avg_dwell_ms,
           likes, reposts, replies, updated_at)
        SELECT
          p.id,
          COALESCE(s.views, 0),
          COALESCE(s.unique_viewers, 0),
          COALESCE(s.total_dwell_ms, 0),
          COALESCE(s.avg_dwell_ms, 0),
          (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id),
          (SELECT COUNT(*) FROM reposts r WHERE r.post_id = p.id),
          (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id),
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        FROM posts p
        LEFT JOIN post_stats_lifetime s ON s.post_id = p.id
    """
    params: list[Any] = []
    if post_id is not None:
        sql += " WHERE p.id = ?"
        params.append(post_id)
    sql += """
        ON CONFLICT(post_id) DO UPDATE SET
          likes = excluded.likes,
          reposts = excluded.reposts,
          replies = excluded.replies,
          updated_at = excluded.updated_at
    """
    cur = conn.execute(sql, params)
    return cur.rowcount
