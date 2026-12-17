/**
 * lib/pipeline-runs.ts — read/write pipeline_runs for /insights health panel.
 * Writers: Python CLI + Dagster (primary). TS helpers cover *:ts parity paths.
 */
import { randomBytes } from "node:crypto";
import type Database from "better-sqlite3";
import { countContractRejects24h } from "./analytics";
import { getDb, type QueryTrace } from "./db";

type DB = Database.Database;

export type PipelineRunStatus = "running" | "success" | "failed";

export interface PipelineRunRow {
  id: string;
  job_name: string;
  asset_key: string | null;
  started_at: string;
  ended_at: string | null;
  duration_ms: number | null;
  rows_in: number | null;
  rows_out: number | null;
  freshness_watermark: string | null;
  status: PipelineRunStatus;
  error: string | null;
  meta_json: string | null;
  created_at: string;
}

export interface PipelineJobSummary {
  job_name: string;
  last_status: PipelineRunStatus | null;
  last_started_at: string | null;
  last_ended_at: string | null;
  last_duration_ms: number | null;
  last_freshness_watermark: string | null;
  last_error: string | null;
  success_count_24h: number;
  failed_count_24h: number;
}

export interface PipelineHealth {
  recent: PipelineRunRow[];
  by_job: PipelineJobSummary[];
  running_count: number;
  failed_count_24h: number;
  success_count_24h: number;
  /** Soft contract rejects written to analytics_event_dead_letters (24h). */
  contract_rejects_24h: number;
}

const ENSURE_SQL = `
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
                               CHECK (freshness_watermark IS NULL OR length(freshness_watermark) BETWEEN 10 AND 64),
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
`;

const SQL_RECENT = [
  "SELECT id, job_name, asset_key, started_at, ended_at, duration_ms,",
  "  rows_in, rows_out, freshness_watermark, status, error, meta_json, created_at",
  "FROM pipeline_runs",
  "ORDER BY started_at DESC, id DESC",
  "LIMIT @limit",
].join("\n");

const SQL_BY_JOB = [
  "WITH latest AS (",
  "  SELECT pr.*,",
  "    ROW_NUMBER() OVER (PARTITION BY job_name ORDER BY started_at DESC, id DESC) AS rn",
  "  FROM pipeline_runs pr",
  "),",
  "counts AS (",
  "  SELECT job_name,",
  "    SUM(CASE WHEN status = 'success'",
  "      AND started_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day') THEN 1 ELSE 0 END) AS success_count_24h,",
  "    SUM(CASE WHEN status = 'failed'",
  "      AND started_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day') THEN 1 ELSE 0 END) AS failed_count_24h",
  "  FROM pipeline_runs",
  "  GROUP BY job_name",
  ")",
  "SELECT l.job_name, l.status AS last_status, l.started_at AS last_started_at,",
  "  l.ended_at AS last_ended_at, l.duration_ms AS last_duration_ms,",
  "  l.freshness_watermark AS last_freshness_watermark, l.error AS last_error,",
  "  COALESCE(c.success_count_24h, 0) AS success_count_24h,",
  "  COALESCE(c.failed_count_24h, 0) AS failed_count_24h",
  "FROM latest l",
  "LEFT JOIN counts c ON c.job_name = l.job_name",
  "WHERE l.rn = 1",
  "ORDER BY l.job_name",
].join("\n");

export function ensurePipelineRunsTable(db: DB = getDb()): void {
  db.exec(ENSURE_SQL);
}

function newRunId(): string {
  return "pr_" + randomBytes(10).toString("hex");
}

export function beginPipelineRun(
  db: DB,
  opts: { job_name: string; asset_key?: string | null; meta?: Record<string, unknown> },
): { id: string; started_at: string; t0: number } {
  ensurePipelineRunsTable(db);
  const id = newRunId();
  const started_at = new Date().toISOString();
  db.prepare(
    `INSERT INTO pipeline_runs (id, job_name, asset_key, started_at, status, meta_json)
     VALUES (?, ?, ?, ?, 'running', ?)`,
  ).run(
    id,
    opts.job_name,
    opts.asset_key ?? null,
    started_at,
    opts.meta ? JSON.stringify(opts.meta) : null,
  );
  return { id, started_at, t0: performance.now() };
}

export function finishPipelineRun(
  db: DB,
  handle: { id: string; t0: number },
  opts: {
    status: "success" | "failed";
    rows_in?: number | null;
    rows_out?: number | null;
    freshness_watermark?: string | null;
    error?: string | null;
    meta?: Record<string, unknown>;
  },
): void {
  ensurePipelineRunsTable(db);
  const ended_at = new Date().toISOString();
  const duration_ms = Math.max(0, Math.round(performance.now() - handle.t0));
  db.prepare(
    `UPDATE pipeline_runs SET
       ended_at = ?, duration_ms = ?, rows_in = ?, rows_out = ?,
       freshness_watermark = ?, status = ?, error = ?,
       meta_json = COALESCE(?, meta_json)
     WHERE id = ?`,
  ).run(
    ended_at,
    duration_ms,
    opts.rows_in ?? null,
    opts.rows_out ?? null,
    opts.freshness_watermark ?? null,
    opts.status,
    opts.error ? String(opts.error).slice(0, 4000) : null,
    opts.meta ? JSON.stringify(opts.meta) : null,
    handle.id,
  );
}

export function getPipelineHealth(opts: { limit?: number } = {}): {
  health: PipelineHealth;
  trace: QueryTrace[];
} {
  const limit = Math.max(5, Math.min(100, opts.limit ?? 25));
  const db = getDb();
  ensurePipelineRunsTable(db);

  const recent = db.prepare(SQL_RECENT).all({ limit }) as PipelineRunRow[];
  const by_job = db.prepare(SQL_BY_JOB).all() as PipelineJobSummary[];
  const running_count = (
    db.prepare("SELECT COUNT(*) AS n FROM pipeline_runs WHERE status = 'running'").get() as {
      n: number;
    }
  ).n;
  const success_count_24h = (
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM pipeline_runs WHERE status = 'success' AND started_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day')",
      )
      .get() as { n: number }
  ).n;
  const failed_count_24h = (
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM pipeline_runs WHERE status = 'failed' AND started_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day')",
      )
      .get() as { n: number }
  ).n;

  const contract_rejects_24h = countContractRejects24h();

  const health: PipelineHealth = {
    recent,
    by_job,
    running_count,
    failed_count_24h,
    success_count_24h,
    contract_rejects_24h,
  };

  const trace: QueryTrace[] = [
    {
      label: "Pipeline runs (recent)",
      sql: SQL_RECENT,
      params: { limit },
      columns: recent[0]
        ? Object.keys(recent[0])
        : [
            "id",
            "job_name",
            "asset_key",
            "started_at",
            "ended_at",
            "duration_ms",
            "rows_in",
            "rows_out",
            "freshness_watermark",
            "status",
            "error",
          ],
      rows: recent as unknown as Record<string, unknown>[],
      note: "Append-only observability log written by Python CLI steps and Dagster assets.",
    },
    {
      label: "Pipeline health by job",
      sql: SQL_BY_JOB,
      params: {},
      columns: by_job[0]
        ? Object.keys(by_job[0])
        : [
            "job_name",
            "last_status",
            "last_started_at",
            "last_duration_ms",
            "last_freshness_watermark",
            "success_count_24h",
            "failed_count_24h",
          ],
      rows: by_job as unknown as Record<string, unknown>[],
      note: "Latest status per job_name plus 24h success/fail counts.",
    },
  ];

  return { health, trace };
}
