/**
 * lib/media.ts — post media rows (images + video) with SQL traces.
 * Takes a better-sqlite3 Database so this module does not import lib/db
 * (avoids a circular dependency with createPost / attachMedia).
 */
import type Database from "better-sqlite3";
import { mediaUrlForPath, tryDeleteUpload } from "./uploads";

export type MediaKind = "image" | "video";

export interface MediaItem {
  id: number;
  post_id: number;
  kind: MediaKind;
  path: string;
  mime: string;
  position: number;
  bytes: number | null;
  duration_ms: number | null;
  poster_path: string | null;
  url: string;
  poster_url: string | null;
}

export interface MediaQueryTrace {
  label: string;
  sql: string;
  params: Record<string, unknown>;
  columns: string[];
  rows: Record<string, unknown>[];
  note?: string;
}

export const MEDIA_SQL = {
  byPost: [
    "SELECT id, post_id, kind, path, mime, position, bytes, duration_ms, poster_path, created_at",
    "FROM media WHERE post_id = @post_id ORDER BY position ASC, id ASC",
  ].join("\n"),
  insert: [
    "INSERT INTO media (post_id, kind, path, mime, position, bytes, duration_ms, poster_path)",
    "VALUES (@post_id, @kind, @path, @mime, @position, @bytes, @duration_ms, @poster_path)",
  ].join(" "),
  deleteForPost: "DELETE FROM media WHERE post_id = @post_id",
} as const;

function mapRow(r: Record<string, unknown>): MediaItem {
  const path = r.path as string;
  const poster = (r.poster_path as string | null) ?? null;
  return {
    id: r.id as number,
    post_id: r.post_id as number,
    kind: r.kind as MediaKind,
    path,
    mime: r.mime as string,
    position: r.position as number,
    bytes: (r.bytes as number | null) ?? null,
    duration_ms: (r.duration_ms as number | null) ?? null,
    poster_path: poster,
    url: mediaUrlForPath(path),
    poster_url: poster ? mediaUrlForPath(poster) : null,
  };
}

export function getMediaForPost(
  db: Database.Database,
  postId: number,
): { media: MediaItem[]; trace: MediaQueryTrace } {
  const params = { post_id: postId };
  const rows = db.prepare(MEDIA_SQL.byPost).all(params) as Record<string, unknown>[];
  return {
    media: rows.map(mapRow),
    trace: {
      label: "Media for post #" + postId,
      sql: MEDIA_SQL.byPost,
      params,
      columns: rows[0] ? Object.keys(rows[0]) : [],
      rows,
      note: "Normalized media table (image|video) ordered by position. Cascades with post DELETE.",
    },
  };
}

export interface MediaInsertInput {
  kind: MediaKind;
  path: string;
  mime: string;
  position: number;
  bytes?: number | null;
  duration_ms?: number | null;
  poster_path?: string | null;
}

export function insertMediaForPost(
  db: Database.Database,
  postId: number,
  items: MediaInsertInput[],
): { media: MediaItem[]; trace: MediaQueryTrace } {
  const insert = db.prepare(MEDIA_SQL.insert);
  const tx = db.transaction((list: MediaInsertInput[]) => {
    for (const m of list) {
      insert.run({
        post_id: postId,
        kind: m.kind,
        path: m.path,
        mime: m.mime,
        position: m.position,
        bytes: m.bytes ?? null,
        duration_ms: m.duration_ms ?? null,
        poster_path: m.poster_path ?? null,
      });
    }
  });
  tx(items);
  const { media, trace } = getMediaForPost(db, postId);
  return {
    media,
    trace: {
      label: "Insert media for post #" + postId,
      sql: MEDIA_SQL.insert,
      params: { post_id: postId, count: items.length },
      columns: ["post_id", "count"],
      rows: [{ post_id: postId, count: items.length }],
      note: trace.note,
    },
  };
}

export function deleteMediaFilesForPost(db: Database.Database, postId: number) {
  const { media } = getMediaForPost(db, postId);
  for (const m of media) {
    tryDeleteUpload(m.path);
    tryDeleteUpload(m.poster_path);
  }
}
