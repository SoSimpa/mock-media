// Client helpers for Under the Hood. Write-action SQL now comes from the API
// (`trace` on DELETE post, POST comment, like/unlike, follow/unfollow). This
// module keeps thread nesting for the comment UI.

import type { CommentView } from './ui-types'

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
