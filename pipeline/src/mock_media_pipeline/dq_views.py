"""
Data-quality checks for view analytics. Fails loudly when any check fails.
Parity target: lib/dq-views.ts
"""

from __future__ import annotations

import sqlite3
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from typing import Any


@dataclass
class DqFailure:
    check: str
    detail: str
    count: int


@dataclass
class DqResult:
    ok: bool
    failures: list[DqFailure]
    checked_at: str

    def as_dict(self) -> dict[str, Any]:
        return {
            "ok": self.ok,
            "failures": [asdict(f) for f in self.failures],
            "checked_at": self.checked_at,
        }


def _fail(failures: list[DqFailure], check: str, detail: str, count: int) -> None:
    if count > 0:
        failures.append(DqFailure(check=check, detail=detail, count=count))


def run_views_dq(conn: sqlite3.Connection) -> DqResult:
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    failures: list[DqFailure] = []

    null_events = conn.execute(
        """
        SELECT COUNT(*) AS n FROM view_events WHERE
          event_id IS NULL OR post_id IS NULL OR session_id IS NULL
          OR surface IS NULL OR started_at IS NULL OR dwell_ms IS NULL OR ingested_at IS NULL
        """
    ).fetchone()["n"]
    _fail(
        failures,
        "nulls_raw",
        "view_events has unexpected NULLs in required columns",
        null_events,
    )

    dupes = conn.execute(
        """
        SELECT COUNT(*) AS n FROM (
          SELECT event_id FROM view_events GROUP BY event_id HAVING COUNT(*) > 1
        )
        """
    ).fetchone()["n"]
    _fail(failures, "dupes_event_id", "Duplicate event_id rows in view_events", dupes)

    bad_dwell = conn.execute(
        "SELECT COUNT(*) AS n FROM view_events WHERE dwell_ms < 0 OR dwell_ms > 300000"
    ).fetchone()["n"]
    _fail(failures, "absurd_dwell", "view_events.dwell_ms outside 0..300000", bad_dwell)

    orphans = conn.execute(
        """
        SELECT COUNT(*) AS n FROM view_events e
        LEFT JOIN posts p ON p.id = e.post_id
        WHERE p.id IS NULL
        """
    ).fetchone()["n"]
    _fail(failures, "orphaned_post_ids", "view_events rows with no matching posts.id", orphans)

    fk = conn.execute("PRAGMA foreign_key_check").fetchall()
    _fail(failures, "foreign_key_check", "PRAGMA foreign_key_check reported rows", len(fk))

    drift_lifetime = conn.execute(
        """
        SELECT COUNT(*) AS n FROM (
          SELECT p.post_id FROM post_stats_lifetime p
          LEFT JOIN (SELECT post_id, COUNT(*) AS c FROM view_events GROUP BY post_id) r
            ON r.post_id = p.post_id
          WHERE p.views <> COALESCE(r.c, 0)
          UNION ALL
          SELECT e.post_id FROM (SELECT post_id, COUNT(*) AS c FROM view_events GROUP BY post_id) e
          LEFT JOIN post_stats_lifetime p ON p.post_id = e.post_id
          WHERE COALESCE(p.views, 0) <> e.c
        )
        """
    ).fetchone()["n"]
    _fail(
        failures,
        "rollup_vs_raw_lifetime",
        "post_stats_lifetime.views does not match COUNT(view_events) — run etl:views --rebuild",
        drift_lifetime,
    )

    drift_daily = conn.execute(
        """
        SELECT COUNT(*) AS n FROM (
          SELECT d.post_id, d.day FROM post_stats_daily d
          LEFT JOIN (
            SELECT post_id, substr(started_at,1,10) AS day, COUNT(*) AS c
            FROM view_events GROUP BY post_id, substr(started_at,1,10)
          ) r ON r.post_id = d.post_id AND r.day = d.day
          WHERE d.views <> COALESCE(r.c, 0)
        )
        """
    ).fetchone()["n"]
    _fail(
        failures,
        "rollup_vs_raw_daily",
        "post_stats_daily.views does not match raw events for some (post_id, day)",
        drift_daily,
    )

    bad_uniques = conn.execute(
        """
        SELECT COUNT(*) AS n FROM post_stats_lifetime
        WHERE unique_viewers > views OR unique_viewers < 0
        """
    ).fetchone()["n"]
    _fail(
        failures,
        "unique_gt_views",
        "unique_viewers > views or negative in lifetime",
        bad_uniques,
    )

    return DqResult(
        ok=len(failures) == 0,
        failures=failures,
        checked_at=datetime.now(UTC).isoformat().replace("+00:00", "Z"),
    )


def assert_views_dq(conn: sqlite3.Connection) -> DqResult:
    result = run_views_dq(conn)
    if not result.ok:
        msg = "; ".join(f"{f.check}({f.count}): {f.detail}" for f in result.failures)
        raise RuntimeError("DQ FAILED: " + msg)
    return result
