"""
Record pipeline step / Dagster asset runs into SQLite ``pipeline_runs``.

Used by CLI wrappers and Dagster assets so /insights can show a health panel.
"""

from __future__ import annotations

import json
import sqlite3
import time
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

ENSURE_SQL = """
CREATE TABLE IF NOT EXISTS pipeline_runs (
  id                   TEXT    NOT NULL PRIMARY KEY
                               CHECK (length(id) BETWEEN 8 AND 64)
                               CHECK (id NOT GLOB '*[^a-zA-Z0-9_-]*'),
  job_name             TEXT    NOT NULL
                               CHECK (length(job_name) BETWEEN 1 AND 64),
  asset_key            TEXT
                               CHECK (asset_key IS NULL OR length(asset_key) BETWEEN 1 AND 128),
  started_at           TEXT    NOT NULL
                               CHECK (length(started_at) BETWEEN 20 AND 40),
  ended_at             TEXT
                               CHECK (ended_at IS NULL OR length(ended_at) BETWEEN 20 AND 40),
  duration_ms          INTEGER CHECK (duration_ms IS NULL OR duration_ms >= 0),
  rows_in              INTEGER CHECK (rows_in IS NULL OR rows_in >= 0),
  rows_out             INTEGER CHECK (rows_out IS NULL OR rows_out >= 0),
  freshness_watermark  TEXT
    CHECK (
      freshness_watermark IS NULL
      OR length(freshness_watermark) BETWEEN 10 AND 64
    ),
  status               TEXT    NOT NULL
                               CHECK (status IN ('running', 'success', 'failed')),
  error                TEXT
                               CHECK (error IS NULL OR length(error) <= 4000),
  meta_json            TEXT,
  created_at           TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_pipeline_runs_job_started
  ON pipeline_runs(job_name, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_pipeline_runs_status_started
  ON pipeline_runs(status, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_pipeline_runs_started
  ON pipeline_runs(started_at DESC);
"""


def utc_now_iso() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def new_run_id() -> str:
    return "pr_" + uuid.uuid4().hex[:20]


def ensure_pipeline_runs_table(conn: sqlite3.Connection) -> None:
    conn.executescript(ENSURE_SQL)


@dataclass
class PipelineRunHandle:
    id: str
    job_name: str
    asset_key: str | None
    started_at: str
    t0: float


def begin_run(
    conn: sqlite3.Connection,
    *,
    job_name: str,
    asset_key: str | None = None,
    meta: dict[str, Any] | None = None,
) -> PipelineRunHandle:
    ensure_pipeline_runs_table(conn)
    run_id = new_run_id()
    started = utc_now_iso()
    conn.execute(
        """
        INSERT INTO pipeline_runs (
          id, job_name, asset_key, started_at, status, meta_json
        ) VALUES (?, ?, ?, ?, 'running', ?)
        """,
        (
            run_id,
            job_name,
            asset_key,
            started,
            json.dumps(meta) if meta else None,
        ),
    )
    conn.commit()
    return PipelineRunHandle(
        id=run_id,
        job_name=job_name,
        asset_key=asset_key,
        started_at=started,
        t0=time.perf_counter(),
    )


def finish_run(
    conn: sqlite3.Connection,
    handle: PipelineRunHandle,
    *,
    status: str,
    rows_in: int | None = None,
    rows_out: int | None = None,
    freshness_watermark: str | None = None,
    error: str | None = None,
    meta: dict[str, Any] | None = None,
) -> None:
    if status not in ("success", "failed"):
        raise ValueError(f"finish status must be success|failed, got {status!r}")
    ensure_pipeline_runs_table(conn)
    ended = utc_now_iso()
    duration_ms = max(0, int((time.perf_counter() - handle.t0) * 1000))
    err = (error or "")[:4000] if error else None
    meta_json = json.dumps(meta) if meta is not None else None
    conn.execute(
        """
        UPDATE pipeline_runs SET
          ended_at = ?,
          duration_ms = ?,
          rows_in = ?,
          rows_out = ?,
          freshness_watermark = ?,
          status = ?,
          error = ?,
          meta_json = COALESCE(?, meta_json)
        WHERE id = ?
        """,
        (
            ended,
            duration_ms,
            rows_in,
            rows_out,
            freshness_watermark,
            status,
            err,
            meta_json,
            handle.id,
        ),
    )
    conn.commit()


@contextmanager
def track_run(
    conn: sqlite3.Connection,
    *,
    job_name: str,
    asset_key: str | None = None,
    meta: dict[str, Any] | None = None,
) -> Iterator[PipelineRunHandle]:
    """Context manager: marks success unless an exception sets failed."""
    handle = begin_run(conn, job_name=job_name, asset_key=asset_key, meta=meta)
    try:
        yield handle
    except Exception as exc:
        finish_run(conn, handle, status="failed", error=f"{type(exc).__name__}: {exc}")
        raise
