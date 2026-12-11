import { daemonHttpUrl } from '../lib/daemon.ts';
import type { MemoryNote, MemoryNoteMeta } from '@nakama/contracts/memory';
import type { SearchHit } from '@nakama/contracts/memory';

export type { MemoryNote, MemoryNoteMeta, SearchHit };

async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(daemonHttpUrl(path), { signal });
  if (!res.ok) throw new Error(`memory ${res.status}`);
  return (await res.json()) as T;
}

/** Every note, as the tree's source (read-only). */
export function getMemoryTree(signal?: AbortSignal): Promise<{ notes: MemoryNoteMeta[] }> {
  return get('/api/memory/tree', signal);
}

export function getMemoryNote(path: string, signal?: AbortSignal): Promise<MemoryNote> {
  return get(`/api/memory/note?path=${encodeURIComponent(path)}`, signal);
}

export function searchMemory(query: string, signal?: AbortSignal): Promise<{ hits: SearchHit[] }> {
  return get(`/api/memory/search?q=${encodeURIComponent(query)}`, signal);
}

export type { GraphNode, GraphEdge } from '@nakama/contracts/memory';
export type { MemoryCategory } from '@nakama/contracts/memory';
import type { GraphEdge, GraphNode } from '@nakama/contracts/memory';
import type { MemoryCategory } from '@nakama/contracts/memory';

/** The map: a node per note, edges from wikilinks and shared tags. */
export function getMemoryGraph(signal?: AbortSignal): Promise<{ nodes: GraphNode[]; edges: GraphEdge[] }> {
  return get('/api/memory/graph', signal);
}

async function send<T>(path: string, init: RequestInit): Promise<T> {
  const res = await fetch(daemonHttpUrl(path), init);
  if (!res.ok) {
    let message = `memory ${res.status}`;
    try {
      message = ((await res.json()) as { message?: string }).message ?? message;
    } catch {
      /* keep the status */
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

/** The customer's fix of a note's group (kept; the analyst never overrides it). */
export function setNoteCategory(path: string, category: MemoryCategory): Promise<{ path: string; category: MemoryCategory }> {
  return send('/api/memory/note/category', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path, category }) });
}

/** The customer's delete: the note's file is removed from their computer. */
export function deleteNote(path: string): Promise<{ deleted: string }> {
  return send(`/api/memory/note?path=${encodeURIComponent(path)}`, { method: 'DELETE' });
}
