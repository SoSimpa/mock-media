"""Shared fixtures: temp SQLite with schema + seed + synthetic view events."""

from __future__ import annotations

import shutil
import sqlite3
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
SCHEMA = REPO / "db" / "schema.sql"
SEED = REPO / "db" / "seed.sql"


def _stamp_migrations(conn: sqlite3.Connection) -> None:
    """Match lib/migrate.ts stampAllMigrations after a fresh schema.sql apply."""
    migrations_dir = REPO / "db" / "migrations"
    ids = sorted(
        p.stem
        for p in migrations_dir.glob("*.sql")
        if p.name[0].isdigit()
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS schema_migrations (
          id TEXT NOT NULL PRIMARY KEY,
          applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        )
        """
    )
    for mid in ids:
        conn.execute("INSERT OR IGNORE INTO schema_migrations (id) VALUES (?)", (mid,))


def _apply_schema_and_seed(db_path: Path) -> None:
    conn = sqlite3.connect(str(db_path))
    try:
        conn.executescript(SCHEMA.read_text(encoding="utf-8"))
        _stamp_migrations(conn)
        # Seed may assume empty tables; ignore FTS noise
        conn.executescript(SEED.read_text(encoding="utf-8"))
        conn.commit()
    finally:
        conn.close()


def _insert_synthetic_views(db_path: Path) -> None:
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    try:
        conn.execute("PRAGMA foreign_keys = ON")
        events = [
            (
                "e_parity_a1______",
                1,
                1,
                "sess_parity_001",
                "feed",
                "2026-12-01T10:00:00.000Z",
                1000,
                "2026-12-01T10:00:01.000Z",
            ),
            (
                "e_parity_a2______",
                1,
                None,
                "sess_parity_002",
                "feed",
                "2026-12-01T11:00:00.000Z",
                3000,
                "2026-12-01T11:00:01.000Z",
            ),
            (
                "e_parity_b1______",
                2,
                2,
                "sess_parity_003",
                "post",
                "2026-12-02T09:00:00.000Z",
                5000,
                "2026-12-02T09:00:01.000Z",
            ),
            (
                "e_parity_b2______",
                2,
                2,
                "sess_parity_003",
                "profile",
                "2026-12-02T09:30:00.000Z",
                2500,
                "2026-12-02T09:30:01.000Z",
            ),
        ]
        conn.executemany(
            """
            INSERT INTO view_events
              (event_id, post_id, viewer_id, session_id, surface, started_at, dwell_ms, ingested_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            events,
        )
        conn.commit()
    finally:
        conn.close()


@pytest.fixture
def synthetic_db(tmp_path: Path) -> Path:
    db_path = tmp_path / "parity.db"
    _apply_schema_and_seed(db_path)
    _insert_synthetic_views(db_path)
    return db_path


@pytest.fixture
def twin_dbs(synthetic_db: Path, tmp_path: Path) -> tuple[Path, Path]:
    a = tmp_path / "py.db"
    b = tmp_path / "ts.db"
    shutil.copy2(synthetic_db, a)
    shutil.copy2(synthetic_db, b)
    return a, b
