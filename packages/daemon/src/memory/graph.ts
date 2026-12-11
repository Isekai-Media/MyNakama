/**
 * The Memories map's data: a node per note; an edge per wikilink to a note that exists, and per pair
 * of notes sharing a tag that only a few notes carry. A tag on more than `TAG_EDGE_MAX` notes (every
 * viewer's "viewer") would join everything to everything and say nothing, so it draws no edges: the
 * edges grow with the notes, not with their square.
 */

import type { MemoryNoteMeta } from './store.js';
import type { GraphEdge, GraphNode } from '@nakama/contracts/memory';

export const TAG_EDGE_MAX = 8;

export function buildGraph(notes: readonly MemoryNoteMeta[]): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const sorted = [...notes].sort((a, b) => a.path.localeCompare(b.path));
  const exists = new Set(sorted.map((n) => n.path));
  const edges = new Map<string, GraphEdge>();
  const key = (a: string, b: string) => (a < b ? `${a}\0${b}` : `${b}\0${a}`);
  for (const n of sorted) {
    for (const to of n.links) {
      if (to === n.path || !exists.has(to)) continue;
      edges.set(key(n.path, to), { from: n.path, to, kind: 'link' });
    }
  }
  const byTag = new Map<string, string[]>();
  for (const n of sorted) for (const t of new Set(n.tags)) byTag.set(t, [...(byTag.get(t) ?? []), n.path]);
  for (const paths of byTag.values()) {
    if (paths.length < 2 || paths.length > TAG_EDGE_MAX) continue;
    for (let i = 0; i < paths.length; i++) {
      for (let j = i + 1; j < paths.length; j++) {
        const k = key(paths[i]!, paths[j]!);
        if (!edges.has(k)) edges.set(k, { from: paths[i]!, to: paths[j]!, kind: 'tag' });
      }
    }
  }
  return {
    nodes: sorted.map((n) => ({ path: n.path, title: n.title, category: n.category, firstLine: n.firstLine, updated: n.updated })),
    edges: [...edges.values()].sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to)),
  };
}
