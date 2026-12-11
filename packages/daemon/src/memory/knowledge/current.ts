/**
 * The knowledge root of this session, for the few writers that are handed only the data dir (the first meeting). Set
 * once by `openKnowledgeRoot` (memory/knowledge/open.ts) and changed by a path change; null until then, when such a writer
 * keeps its app-private place.
 */
let source: (() => string) | null = null;

export function setKnowledgeRootSource(next: (() => string) | null): void {
  source = next;
}

export function currentKnowledgeRoot(): string | null {
  return source ? source() : null;
}
