"""
Run dbt-duckdb against the attached SQLite OLTP DB and export Parquet.

Replaces the Node DuckDB builder for new work (see docs/warehouse.md).
"""

from __future__ import annotations

import json
import os
import sqlite3
import subprocess
import sys
import time
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import duckdb


def repo_root() -> Path:
    return Path(__file__).resolve().parents[3]


def dbt_dir() -> Path:
    return repo_root() / "dbt"


def warehouse_paths(root: Path | None = None) -> dict[str, Path]:
    base = root or Path(os.environ.get("WAREHOUSE_ROOT", str(repo_root() / "warehouse")))
    return {
        "dir": base,
        "out": base / "out",
        "db": base / "mock_media.duckdb",
        "meta": base / "_meta.json",
    }


PARQUET_TABLES = [
    "dim_date",
    "dim_user",
    "dim_post",
    "dim_surface",
    "fact_post_views",
    "fact_engagement",
    "fact_posts",
]


@dataclass
class WarehouseResult:
    engine: str
    duckdb_path: str
    parquet_dir: str
    full_rebuild: bool
    rows: dict[str, int]
    reconciliation: list[dict[str, Any]]
    elapsed_ms: int
    partition_date: str | None = None

    def as_dict(self) -> dict[str, Any]:
        return {
            "engine": self.engine,
            "duckdb_path": self.duckdb_path,
            "parquet_dir": self.parquet_dir,
            "full_rebuild": self.full_rebuild,
            "partition_date": self.partition_date,
            "rows": self.rows,
            "reconciliation": self.reconciliation,
            "elapsed_ms": self.elapsed_ms,
        }


def _run_dbt(
    args: list[str],
    *,
    sqlite_path: Path,
    duckdb_path: Path,
    full_refresh: bool = False,
    partition_date: str | None = None,
) -> None:
    env = os.environ.copy()
    env["MOCK_MEDIA_SQLITE"] = str(sqlite_path.resolve())
    env["MOCK_MEDIA_DUCKDB"] = str(duckdb_path.resolve())
    env["DBT_PROFILES_DIR"] = str(dbt_dir())
    cmd = ["dbt", *args, "--project-dir", str(dbt_dir()), "--profiles-dir", str(dbt_dir())]
    # --full-refresh only for explicit rebuilds (never the default incremental path).
    if full_refresh and args and args[0] in {"run", "build"}:
        cmd.append("--full-refresh")
    if partition_date and args and args[0] in {"run", "build"}:
        cmd.extend(["--vars", json.dumps({"partition_date": partition_date})])
    proc = subprocess.run(cmd, cwd=str(dbt_dir()), env=env, capture_output=True, text=True)
    if proc.returncode != 0:
        sys.stderr.write(proc.stdout or "")
        sys.stderr.write(proc.stderr or "")
        raise RuntimeError(f"dbt {' '.join(args)} failed with exit {proc.returncode}")
    for line in (proc.stdout or "").splitlines():
        if any(tok in line for tok in ("Completed successfully", "Done.", "PASS=", "FAIL=")):
            print(line)


def export_parquet(duckdb_path: Path, out_dir: Path) -> dict[str, int]:
    out_dir.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect(str(duckdb_path))
    rows: dict[str, int] = {}
    try:
        for table in PARQUET_TABLES:
            n = con.execute(f"SELECT COUNT(*)::INTEGER FROM main.{table}").fetchone()[0]
            rows[table] = int(n)
            out = (out_dir / f"{table}.parquet").as_posix()
            con.execute(f"COPY (SELECT * FROM main.{table}) TO '{out}' (FORMAT PARQUET)")
    finally:
        con.close()
    return rows


def reconcile(sqlite_path: Path, rows: dict[str, int]) -> list[dict[str, Any]]:
    s = sqlite3.connect(str(sqlite_path))
    try:
        sqlite_users = s.execute("SELECT COUNT(*) FROM users").fetchone()[0]
        sqlite_posts = s.execute("SELECT COUNT(*) FROM posts").fetchone()[0]
        sqlite_views = s.execute("SELECT COUNT(*) FROM view_events").fetchone()[0]
        sqlite_likes = s.execute("SELECT COUNT(*) FROM likes").fetchone()[0]
    finally:
        s.close()

    return [
        {
            "check": "dim_user_vs_users",
            "ok": rows.get("dim_user") == sqlite_users,
            "detail": f"duck={rows.get('dim_user')} sqlite={sqlite_users}",
        },
        {
            "check": "dim_post_vs_posts",
            "ok": rows.get("dim_post") == sqlite_posts,
            "detail": f"duck={rows.get('dim_post')} sqlite={sqlite_posts}",
        },
        {
            "check": "fact_post_views_vs_view_events",
            "ok": rows.get("fact_post_views") == sqlite_views,
            "detail": f"duck={rows.get('fact_post_views')} sqlite={sqlite_views}",
        },
        {
            "check": "fact_engagement_likes_subset",
            "ok": (rows.get("fact_engagement") or 0) >= sqlite_likes,
            "detail": f"duck_engagement={rows.get('fact_engagement')} sqlite_likes={sqlite_likes}",
        },
    ]


def build_warehouse(
    *,
    sqlite_path: Path | str | None = None,
    full_rebuild: bool = False,
    skip_tests: bool = False,
    partition_date: str | None = None,
) -> WarehouseResult:
    """Build warehouse via dbt.

    Incremental facts use DuckDB ``delete+insert`` (not ``merge``). Pass
    ``partition_date`` (YYYY-MM-DD) so a daily run only rebuilds that day;
    omit it to use watermark filters on ``ingested_at`` / ``created_at``.
    ``full_rebuild`` is the only path that passes ``dbt --full-refresh``.
    """
    t0 = time.time()
    root = repo_root()
    sqlite = Path(sqlite_path) if sqlite_path else Path(
        os.environ.get("DATABASE_PATH", str(root / "data" / "app.db"))
    )
    if not sqlite.exists():
        raise FileNotFoundError(f"SQLite DB not found: {sqlite}")

    paths = warehouse_paths()
    paths["dir"].mkdir(parents=True, exist_ok=True)
    paths["out"].mkdir(parents=True, exist_ok=True)

    if full_rebuild and paths["db"].exists():
        paths["db"].unlink(missing_ok=True)
        Path(str(paths["db"]) + ".wal").unlink(missing_ok=True)

    _run_dbt(["deps"], sqlite_path=sqlite, duckdb_path=paths["db"])
    _run_dbt(
        ["build"] if not skip_tests else ["run"],
        sqlite_path=sqlite,
        duckdb_path=paths["db"],
        full_refresh=full_rebuild,
        partition_date=None if full_rebuild else partition_date,
    )

    rows = export_parquet(paths["db"], paths["out"])
    reconciliation = reconcile(sqlite, rows)
    elapsed_ms = int((time.time() - t0) * 1000)

    meta = {
        "built_at": datetime.now(UTC).isoformat().replace("+00:00", "Z"),
        "engine": "dbt-duckdb",
        "duckdb_path": str(paths["db"]),
        "parquet_dir": str(paths["out"]),
        "rows": rows,
        "reconciliation": reconciliation,
        "full_rebuild": full_rebuild,
        "partition_date": partition_date,
    }
    paths["meta"].write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")

    return WarehouseResult(
        engine="dbt-duckdb",
        duckdb_path=str(paths["db"]),
        parquet_dir=str(paths["out"]),
        full_rebuild=full_rebuild,
        rows=rows,
        reconciliation=reconciliation,
        elapsed_ms=elapsed_ms,
        partition_date=partition_date,
    )
