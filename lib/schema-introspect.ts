/**
 * lib/schema-introspect.ts — read live SQLite catalog metadata for the schema explorer.
 * SERVER ONLY (uses better-sqlite3 via lib/db).
 */
import { getDb } from "./db";

export interface SchemaColumn {
  cid: number;
  name: string;
  type: string;
  notnull: boolean;
  dflt_value: string | null;
  pk: number;
}

export interface SchemaIndex {
  name: string;
  unique: boolean;
  origin: string;
  partial: boolean;
  columns: string[];
  sql: string | null;
}

export interface SchemaForeignKey {
  id: number;
  seq: number;
  table: string;
  from: string;
  to: string;
  on_update: string;
  on_delete: string;
  match: string;
}

export interface SchemaTable {
  name: string;
  type: "table" | "view";
  sql: string | null;
  columns: SchemaColumn[];
  indexes: SchemaIndex[];
  foreignKeys: SchemaForeignKey[];
}

export interface SchemaGraphEdge {
  fromTable: string;
  fromColumn: string;
  toTable: string;
  toColumn: string;
  onDelete: string;
  onUpdate: string;
}

export interface SchemaSnapshot {
  tables: SchemaTable[];
  edges: SchemaGraphEdge[];
  /** sqlite_master rows used to build the snapshot (for Under the Hood / teaching). */
  masterSql: string;
}

const MASTER_SQL = [
  "SELECT type, name, tbl_name, sql",
  "FROM sqlite_master",
  "WHERE name NOT LIKE 'sqlite_%'",
  "  AND name NOT LIKE '%_fts%'",
  "  AND name NOT LIKE '%_fts_%'",
  "  AND type IN ('table', 'index', 'view')",
  "ORDER BY type, name",
].join("\n");

function listUserTables(): { name: string; type: "table" | "view"; sql: string | null }[] {
  const rows = getDb()
    .prepare(
      [
        "SELECT type, name, sql FROM sqlite_master",
        "WHERE type IN ('table', 'view')",
        "  AND name NOT LIKE 'sqlite_%'",
        "  AND name NOT LIKE '%_fts%'",
        "  AND name NOT LIKE '%_fts_%'",
        "ORDER BY name",
      ].join("\n"),
    )
    .all() as { type: "table" | "view"; name: string; sql: string | null }[];
  return rows;
}

function tableColumns(table: string): SchemaColumn[] {
  const rows = getDb().prepare(`PRAGMA table_info(${quoteIdent(table)})`).all() as {
    cid: number;
    name: string;
    type: string;
    notnull: number;
    dflt_value: string | null;
    pk: number;
  }[];
  return rows.map((r) => ({
    cid: r.cid,
    name: r.name,
    type: r.type || "ANY",
    notnull: Boolean(r.notnull),
    dflt_value: r.dflt_value,
    pk: r.pk,
  }));
}

function tableForeignKeys(table: string): SchemaForeignKey[] {
  const rows = getDb().prepare(`PRAGMA foreign_key_list(${quoteIdent(table)})`).all() as {
    id: number;
    seq: number;
    table: string;
    from: string;
    to: string;
    on_update: string;
    on_delete: string;
    match: string;
  }[];
  return rows.map((r) => ({
    id: r.id,
    seq: r.seq,
    table: r.table,
    from: r.from,
    to: r.to,
    on_update: r.on_update,
    on_delete: r.on_delete,
    match: r.match,
  }));
}

function tableIndexes(table: string): SchemaIndex[] {
  const list = getDb().prepare(`PRAGMA index_list(${quoteIdent(table)})`).all() as {
    name: string;
    unique: number;
    origin: string;
    partial: number;
  }[];
  return list.map((idx) => {
    const cols = getDb()
      .prepare(`PRAGMA index_info(${quoteIdent(idx.name)})`)
      .all() as { seqno: number; name: string | null }[];
    const master = getDb()
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = @name")
      .get({ name: idx.name }) as { sql: string | null } | undefined;
    return {
      name: idx.name,
      unique: Boolean(idx.unique),
      origin: idx.origin,
      partial: Boolean(idx.partial),
      columns: cols.map((c) => c.name ?? "(rowid)").filter(Boolean),
      sql: master?.sql ?? null,
    };
  });
}

/** Quote an identifier for PRAGMA table_info("name") — names come from sqlite_master only. */
function quoteIdent(name: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    throw new Error("Unexpected SQLite identifier: " + name);
  }
  return '"' + name + '"';
}

/** Build a full schema snapshot from sqlite_master + PRAGMA introspection. */
export function introspectSchema(): SchemaSnapshot {
  const tables = listUserTables().map((t) => ({
    name: t.name,
    type: t.type,
    sql: t.sql,
    columns: tableColumns(t.name),
    indexes: t.type === "table" ? tableIndexes(t.name) : [],
    foreignKeys: t.type === "table" ? tableForeignKeys(t.name) : [],
  }));

  const edges: SchemaGraphEdge[] = [];
  for (const t of tables) {
    for (const fk of t.foreignKeys) {
      edges.push({
        fromTable: t.name,
        fromColumn: fk.from,
        toTable: fk.table,
        toColumn: fk.to,
        onDelete: fk.on_delete,
        onUpdate: fk.on_update,
      });
    }
  }

  return { tables, edges, masterSql: MASTER_SQL };
}
