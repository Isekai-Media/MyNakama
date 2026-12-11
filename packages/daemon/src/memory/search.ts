/**
 * The second brain's local full-text index: plain code, no dependency, held in memory and updated
 * on every write (the store calls `upsert`). Title, tags and body are searched; every query word
 * must match, the last one as a prefix (search while typing). There are no embeddings: it is a word index.
 */

import type { SearchHit } from '@nakama/contracts/memory';

const MIN_TOKEN_LENGTH = 2;
const WEIGHT = { title: 3, tags: 2, body: 1 } as const;
const DEFAULT_LIMIT = 20;
const SNIPPET_RADIUS = 60;

export interface IndexedNote {
  path: string;
  title: string;
  body: string;
  tags: string[];
}

interface Entry {
  title: string;
  body: string;
  fields: { title: Set<string>; tags: Set<string>; body: Set<string> };
}

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length >= MIN_TOKEN_LENGTH);
}

function has(words: Set<string>, term: string, prefix: boolean): boolean {
  if (words.has(term)) return true;
  if (!prefix) return false;
  for (const w of words) if (w.startsWith(term)) return true;
  return false;
}

function snippet(body: string, terms: string[]): string {
  const lower = body.toLowerCase();
  const at = terms.map((t) => lower.indexOf(t)).filter((i) => i >= 0).sort((a, b) => a - b)[0] ?? 0;
  const start = Math.max(0, at - SNIPPET_RADIUS);
  const text = body.slice(start, at + SNIPPET_RADIUS).replace(/\s+/g, ' ').trim();
  return `${start > 0 ? '…' : ''}${text}${at + SNIPPET_RADIUS < body.length ? '…' : ''}`;
}

export class MemoryIndex {
  private readonly entries = new Map<string, Entry>();

  upsert(note: IndexedNote): void {
    this.entries.set(note.path, {
      title: note.title,
      body: note.body,
      fields: {
        title: new Set(tokenize(note.title)),
        tags: new Set(note.tags.flatMap(tokenize)),
        body: new Set(tokenize(note.body)),
      },
    });
  }

  remove(path: string): void {
    this.entries.delete(path);
  }

  get size(): number {
    return this.entries.size;
  }

  search(query: string, limit = DEFAULT_LIMIT): SearchHit[] {
    const terms = tokenize(query);
    if (terms.length === 0) return [];
    const hits: SearchHit[] = [];
    for (const [path, e] of this.entries) {
      let score = 0;
      let all = true;
      terms.forEach((term, i) => {
        const prefix = i === terms.length - 1;
        let s = 0;
        for (const field of ['title', 'tags', 'body'] as const) if (has(e.fields[field], term, prefix)) s += WEIGHT[field];
        if (s === 0) all = false;
        score += s;
      });
      if (all) hits.push({ path, title: e.title, score, snippet: snippet(e.body, terms) });
    }
    return hits.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path)).slice(0, limit);
  }
}
