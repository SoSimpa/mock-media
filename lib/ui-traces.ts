// Educational traces for write actions. The API does not return a trace for
// DELETE /api/posts/:id or POST /api/posts/:id/comments, so the UI reconstructs
// the statements from lib/db.ts (SQL.deletePost, SQL.insertComment) and db/schema.sql.
// They are labelled as reconstructed so nobody mistakes them for a server trace.

import type { CommentView, PostView, QueryTrace } from './ui-types'

export function deletePostTraces(post: PostView, viewerId: number): QueryTrace[] {
  const likes = post.like_count
  const comments = post.comment_count
  return [
    {
      label: 'Delete post #' + post.id + ' (reconstructed from lib/db.ts SQL.deletePost)',
      sql:
        '-- 1. Ownership check (lib/db.ts SQL.postAuthor)\n' +
        'SELECT author_id FROM posts WHERE id = @post_id;\n\n' +
        '-- 2. Delete, guarded again by author_id\n' +
        'DELETE FROM posts\nWHERE id = @post_id AND author_id = @author_id;',
      params: { post_id: post.id, author_id: viewerId },
      columns: ['post_id', 'author_id', 'body', 'deleted'],
      rows: [{ post_id: post.id, author_id: post.author.id, body: post.body, deleted: 1 }],
      note:
        'The API checks the author first (403 FORBIDDEN if it is someone else\'s post) and the DELETE repeats the check with author_id. ' +
        'DELETE /api/posts/:id answers { ok: true } without a trace, so this statement is shown from the backend source.',
    },
    {
      label: 'ON DELETE CASCADE: rows removed with the post',
      sql:
        '-- Foreign keys in db/schema.sql (enforced because lib/db.ts sets PRAGMA foreign_keys = ON):\n' +
        '--   likes.post_id              REFERENCES posts(id)    ON DELETE CASCADE\n' +
        '--   comments.post_id           REFERENCES posts(id)    ON DELETE CASCADE\n' +
        '--   comments(parent_comment_id, post_id)\n' +
        '--                              REFERENCES comments(id, post_id) ON DELETE CASCADE\n\n' +
        '-- Equivalent effect, run automatically by SQLite inside the same delete:\n' +
        'DELETE FROM likes    WHERE post_id = @post_id;\n' +
        'DELETE FROM comments WHERE post_id = @post_id;  -- includes threaded replies',
      params: { post_id: post.id },
      columns: ['table', 'rows_removed', 'removed_by'],
      rows: [
        { table: 'posts', rows_removed: 1, removed_by: 'DELETE statement' },
        { table: 'likes', rows_removed: likes, removed_by: 'ON DELETE CASCADE' },
        { table: 'comments', rows_removed: comments, removed_by: 'ON DELETE CASCADE' },
      ],
      note:
        'Counts come from the post\'s like_count and comment_count just before deletion (comment_count includes replies). ' +
        'Without ON DELETE CASCADE these rows would be left orphaned, or the delete would fail if the FK restricted it. ' +
        'Cascades keep the database consistent without extra application code.',
    },
  ]
}

/** Depth-first ordering of a flat comment list into threads. */
export interface ThreadNode {
  comment: CommentView
  depth: number
  parentAuthor: string | null
  children: ThreadNode[]
}

export function buildThreads(comments: CommentView[]): ThreadNode[] {
  const byId = new Map<number, CommentView>(comments.map((c) => [c.id, c]))
  const nodes = new Map<number, ThreadNode>()
  for (const c of comments) nodes.set(c.id, { comment: c, depth: 0, parentAuthor: null, children: [] })
  const roots: ThreadNode[] = []
  for (const c of comments) {
    const node = nodes.get(c.id)!
    const parent = c.parent_comment_id != null ? nodes.get(c.parent_comment_id) : undefined
    if (parent && parent !== node) {
      node.parentAuthor = byId.get(c.parent_comment_id!)?.author.username ?? null
      parent.children.push(node)
    } else {
      roots.push(node)
    }
  }
  const setDepth = (n: ThreadNode, d: number, seen: Set<number>) => {
    if (seen.has(n.comment.id)) return
    seen.add(n.comment.id)
    n.depth = d
    n.children.forEach((ch) => setDepth(ch, d + 1, seen))
  }
  const seen = new Set<number>()
  roots.forEach((r) => setDepth(r, 0, seen))
  return roots
}

export function flattenThreads(roots: ThreadNode[]): ThreadNode[] {
  const out: ThreadNode[] = []
  const visit = (n: ThreadNode) => {
    out.push(n)
    n.children.forEach(visit)
  }
  roots.forEach(visit)
  return out
}

export function replyTraces(postId: number, reply: CommentView, parent: CommentView | null, all: CommentView[]): QueryTrace[] {
  const ordered = flattenThreads(buildThreads(all))
  return [
    {
      label:
        (parent ? 'Insert reply to comment #' + parent.id : 'Insert top-level comment') +
        ' on post #' + postId + ' (reconstructed from lib/db.ts SQL.insertComment)',
      sql:
        (parent
          ? '-- Parent must be a comment on the SAME post (checked in createComment, and by the\n' +
            '-- composite FK (parent_comment_id, post_id) -> comments(id, post_id)):\n' +
            'SELECT post_id FROM comments WHERE id = @parent_comment_id;\n\n'
          : '') +
        'INSERT INTO comments (post_id, author_id, parent_comment_id, body)\n' +
        'VALUES (@post_id, @author_id, @parent_comment_id, @body);',
      params: { post_id: postId, author_id: reply.author.id, parent_comment_id: reply.parent_comment_id, body: reply.body },
      columns: ['id', 'post_id', 'author_id', 'parent_comment_id', 'body', 'created_at'],
      rows: [{
        id: reply.id, post_id: reply.post_id, author_id: reply.author.id,
        parent_comment_id: reply.parent_comment_id, body: reply.body, created_at: reply.created_at,
      }],
      note:
        'parent_comment_id is a self-referencing foreign key: it points at comments.id (NULL for top-level comments). ' +
        'author_id comes from the verified session cookie, never from the request body.',
    },
    {
      label: 'Build the thread (UI-side, from the flat comment list)',
      sql:
        '-- The API returns a flat list (lib/db.ts SQL.postComments):\n' +
        'SELECT c.id, c.post_id, c.parent_comment_id, c.body, c.created_at, u.username\n' +
        'FROM comments c JOIN users u ON u.id = c.author_id\n' +
        'WHERE c.post_id = @post_id\n' +
        'ORDER BY c.created_at ASC, c.id ASC;\n\n' +
        '-- The same thread order could be produced in SQL with a recursive CTE:\n' +
        'WITH RECURSIVE thread(id, parent_comment_id, depth, path) AS (\n' +
        '  SELECT id, parent_comment_id, 0, printf(\'%012d\', id)\n' +
        '  FROM comments WHERE post_id = @post_id AND parent_comment_id IS NULL\n' +
        '  UNION ALL\n' +
        '  SELECT c.id, c.parent_comment_id, t.depth + 1, t.path || \'/\' || printf(\'%012d\', c.id)\n' +
        '  FROM comments c JOIN thread t ON c.parent_comment_id = t.id\n' +
        ')\n' +
        'SELECT * FROM thread ORDER BY path;  -- parents directly followed by their replies',
      params: { post_id: postId },
      columns: ['id', 'parent_comment_id', 'depth', 'username', 'body'],
      rows: ordered.map((n) => ({
        id: n.comment.id,
        parent_comment_id: n.comment.parent_comment_id,
        depth: n.depth,
        username: n.comment.author.username,
        body: n.comment.body,
      })),
      note: 'The API does not use a recursive CTE today; the UI groups the flat rows by parent_comment_id. Rows are shown in thread order with their depth.',
    },
  ]
}
