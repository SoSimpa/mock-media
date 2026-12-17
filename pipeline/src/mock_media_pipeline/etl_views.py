"""
Idempotent incremental ETL: view_events → post_stats_daily / post_stats_lifetime.

Watermark on (ingested_at, event_id). Dirty (post_id, day) pairs are fully
recomputed from raw so re-runs are identical. --rebuild clears rollups.
Parity target: lib/etl-views.ts
"""

from __future__ import annotations

import math
import sqlite3
from dataclasses import dataclass
from typing import Any

from mock_media_pipeline import VIEWS_PIPELINE


@dataclass
class EtlResult:
    processed_events: int
    dirty_days: int
    dirty_posts: int
    watermark_at: str | None
    watermark_event_id: str | None
    rebuilt: bool

    def as_dict(self) -> dict[str, Any]:
        return {
            "processed_events": self.processed_events,
            "dirty_days": self.dirty_days,
            "dirty_posts": self.dirty_posts,
            "watermark_at": self.watermark_at,
            "watermark_event_id": self.watermark_event_id,
            "rebuilt": self.rebuilt,
        }


def percentile(sorted_vals: list[int], p: float) -> int | None:
    """Match TypeScript: ceil((p/100)*n) - 1, clamped."""
    if not sorted_vals:
        return None
    idx = min(len(sorted_vals) - 1, max(0, math.ceil((p / 100) * len(sorted_vals)) - 1))
    return sorted_vals[idx]


def day_of(iso: str) -> str:
    return iso[:10]


def viewer_key(viewer_id: int | None, session_id: str) -> str:
    return f"u:{viewer_id}" if viewer_id is not None else f"s:{session_id}"


def get_watermark(conn: sqlite3.Connection) -> dict[str, str | None] | None:
    row = conn.execute(
        "SELECT watermark_at, watermark_event_id FROM etl_watermarks WHERE pipeline = ?",
        (VIEWS_PIPELINE,),
    ).fetchone()
    if row is None:
        return None
    return {
        "watermark_at": row["watermark_at"],
        "watermark_event_id": row["watermark_event_id"],
    }


def set_watermark(conn: sqlite3.Connection, at: str, event_id: str | None) -> None:
    conn.execute(
        """
        INSERT INTO etl_watermarks (pipeline, watermark_at, watermark_event_id, updated_at)
        VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT(pipeline) DO UPDATE SET
          watermark_at = excluded.watermark_at,
          watermark_event_id = excluded.watermark_event_id,
          updated_at = excluded.updated_at
        """,
        (VIEWS_PIPELINE, at, event_id),
    )


def select_new_events(
    conn: sqlite3.Connection, wm: dict[str, str | None] | None
) -> list[sqlite3.Row]:
    sql = """
        SELECT event_id, post_id, viewer_id, session_id, started_at, dwell_ms, ingested_at
        FROM view_events
    """
    if wm is None:
        return list(
            conn.execute(sql + " ORDER BY ingested_at ASC, event_id ASC").fetchall()
        )
    return list(
        conn.execute(
            sql
            + """
            WHERE ingested_at > ?
               OR (ingested_at = ? AND event_id > ?)
            ORDER BY ingested_at ASC, event_id ASC
            """,
            (wm["watermark_at"], wm["watermark_at"], wm["watermark_event_id"] or ""),
        ).fetchall()
    )


def aggregate_events(events: list[sqlite3.Row] | list[dict[str, Any]]) -> dict[str, Any]:
    viewers: set[str] = set()
    dwells: list[int] = []
    total = 0
    for e in events:
        viewers.add(viewer_key(e["viewer_id"], e["session_id"]))
        dwells.append(int(e["dwell_ms"]))
        total += int(e["dwell_ms"])
    dwells.sort()
    views = len(events)
    return {
        "views": views,
        "unique_viewers": len(viewers),
        "total_dwell_ms": total,
        "avg_dwell_ms": 0 if views == 0 else total / views,
        "p50_dwell_ms": percentile(dwells, 50),
        "p90_dwell_ms": percentile(dwells, 90),
    }


def recompute_day(conn: sqlite3.Connection, post_id: int, day: str) -> None:
    rows = conn.execute(
        """
        SELECT event_id, post_id, viewer_id, session_id, started_at, dwell_ms, ingested_at
        FROM view_events
        WHERE post_id = ? AND substr(started_at, 1, 10) = ?
        """,
        (post_id, day),
    ).fetchall()

    if not rows:
        conn.execute(
            "DELETE FROM post_stats_daily WHERE post_id = ? AND day = ?",
            (post_id, day),
        )
        return

    agg = aggregate_events(rows)
    conn.execute(
        """
        INSERT INTO post_stats_daily
          (post_id, day, views, unique_viewers, total_dwell_ms, avg_dwell_ms,
           p50_dwell_ms, p90_dwell_ms, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT(post_id, day) DO UPDATE SET
          views = excluded.views,
          unique_viewers = excluded.unique_viewers,
          total_dwell_ms = excluded.total_dwell_ms,
          avg_dwell_ms = excluded.avg_dwell_ms,
          p50_dwell_ms = excluded.p50_dwell_ms,
          p90_dwell_ms = excluded.p90_dwell_ms,
          updated_at = excluded.updated_at
        """,
        (
            post_id,
            day,
            agg["views"],
            agg["unique_viewers"],
            agg["total_dwell_ms"],
            agg["avg_dwell_ms"],
            agg["p50_dwell_ms"],
            agg["p90_dwell_ms"],
        ),
    )


def recompute_lifetime(conn: sqlite3.Connection, post_id: int) -> None:
    rows = conn.execute(
        """
        SELECT event_id, post_id, viewer_id, session_id, started_at, dwell_ms, ingested_at
        FROM view_events WHERE post_id = ?
        """,
        (post_id,),
    ).fetchall()

    if not rows:
        conn.execute("DELETE FROM post_stats_lifetime WHERE post_id = ?", (post_id,))
        return

    agg = aggregate_events(rows)
    # Preserve engagement counters if the row already exists (ETL views only
    # updates view metrics; interest ETL syncs likes/reposts/replies).
    existing = conn.execute(
        "SELECT likes, reposts, replies FROM post_stats_lifetime WHERE post_id = ?",
        (post_id,),
    ).fetchone()
    likes = existing["likes"] if existing else 0
    reposts = existing["reposts"] if existing else 0
    replies = existing["replies"] if existing else 0

    conn.execute(
        """
        INSERT INTO post_stats_lifetime
          (post_id, views, unique_viewers, total_dwell_ms, avg_dwell_ms,
           p50_dwell_ms, p90_dwell_ms, likes, reposts, replies, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ON CONFLICT(post_id) DO UPDATE SET
          views = excluded.views,
          unique_viewers = excluded.unique_viewers,
          total_dwell_ms = excluded.total_dwell_ms,
          avg_dwell_ms = excluded.avg_dwell_ms,
          p50_dwell_ms = excluded.p50_dwell_ms,
          p90_dwell_ms = excluded.p90_dwell_ms,
          updated_at = excluded.updated_at
        """,
        (
            post_id,
            agg["views"],
            agg["unique_viewers"],
            agg["total_dwell_ms"],
            agg["avg_dwell_ms"],
            agg["p50_dwell_ms"],
            agg["p90_dwell_ms"],
            likes,
            reposts,
            replies,
        ),
    )


def run_views_etl(conn: sqlite3.Connection, *, rebuild: bool = False) -> EtlResult:
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")

    wm = None if rebuild else get_watermark(conn)
    events = [] if rebuild else select_new_events(conn, wm)

    if len(events) == 0 and not rebuild:
        return EtlResult(
            processed_events=0,
            dirty_days=0,
            dirty_posts=0,
            watermark_at=wm["watermark_at"] if wm else None,
            watermark_event_id=wm["watermark_event_id"] if wm else None,
            rebuilt=False,
        )

    dirty_days: set[str] = set()
    dirty_posts: set[int] = set()

    if rebuild:
        for (post_id,) in conn.execute("SELECT DISTINCT post_id FROM view_events"):
            dirty_posts.add(int(post_id))
        for post_id, day in conn.execute(
            "SELECT DISTINCT post_id, substr(started_at, 1, 10) AS day FROM view_events"
        ):
            dirty_days.add(f"{post_id}|{day}")
    else:
        for e in events:
            dirty_posts.add(int(e["post_id"]))
            dirty_days.add(f"{e['post_id']}|{day_of(e['started_at'])}")

    # Manual transaction — DML must not precede BEGIN (sqlite3 autobegins).
    prev_isolation = conn.isolation_level
    conn.isolation_level = None
    try:
        conn.execute("BEGIN")
        if rebuild:
            conn.execute("DELETE FROM post_stats_daily")
            conn.execute("DELETE FROM post_stats_lifetime")
            conn.execute(
                "DELETE FROM etl_watermarks WHERE pipeline = ?", (VIEWS_PIPELINE,)
            )
        for key in dirty_days:
            post_id_str, day = key.split("|", 1)
            recompute_day(conn, int(post_id_str), day)
        for post_id in dirty_posts:
            recompute_lifetime(conn, post_id)

        tip = conn.execute(
            """
            SELECT ingested_at, event_id FROM view_events
            ORDER BY ingested_at DESC, event_id DESC LIMIT 1
            """
        ).fetchone()
        if tip:
            set_watermark(conn, tip["ingested_at"], tip["event_id"])
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise
    finally:
        conn.isolation_level = prev_isolation

    tip_wm = get_watermark(conn)
    if rebuild:
        processed = conn.execute("SELECT COUNT(*) AS n FROM view_events").fetchone()["n"]
    else:
        processed = len(events)

    return EtlResult(
        processed_events=int(processed),
        dirty_days=len(dirty_days),
        dirty_posts=len(dirty_posts),
        watermark_at=tip_wm["watermark_at"] if tip_wm else None,
        watermark_event_id=tip_wm["watermark_event_id"] if tip_wm else None,
        rebuilt=rebuild,
    )
