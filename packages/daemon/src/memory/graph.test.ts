/** The map's data: a node per note, edges from wikilinks and from tags only a few notes share
 *  (a tag every viewer carries would join everything to everything and say nothing). */
import { describe, expect, it } from 'vitest';
import { TAG_EDGE_MAX, buildGraph } from './graph.js';
import type { MemoryNoteMeta } from './store.js';

const meta = (path: string, o: Partial<MemoryNoteMeta> = {}): MemoryNoteMeta => ({
  path, title: path, tags: [], updated: null, created: null, category: 'topics', links: [], firstLine: '', ...o,
});

describe('buildGraph', () => {
  it('a node per note, and an edge per wikilink to a note that exists', () => {
    const g = buildGraph([
      meta('log/2026-10-16.md', { category: 'log', links: ['people/sam.md', 'people/gone.md'] }),
      meta('people/sam.md', { category: 'people', firstLine: 'Chatted twice.' }),
    ]);
    expect(g.nodes.map((n) => n.path)).toEqual(['log/2026-10-16.md', 'people/sam.md']);
    expect(g.nodes[1]).toMatchObject({ title: 'people/sam.md', category: 'people', firstLine: 'Chatted twice.' });
    expect(g.edges).toEqual([{ from: 'log/2026-10-16.md', to: 'people/sam.md', kind: 'link' }]);
  });

  it('shared tags join notes, unless the tag is too common to mean anything; a link wins over a tag', () => {
    const g = buildGraph([
      meta('a.md', { tags: ['hades', 'viewer'], links: ['b.md'] }),
      meta('b.md', { tags: ['hades', 'viewer'] }),
      meta('c.md', { tags: ['hades', 'viewer'] }),
      ...Array.from({ length: TAG_EDGE_MAX }, (_, i) => meta(`v${i}.md`, { tags: ['viewer'] })),
    ]);
    const pairs = g.edges.map((e) => `${e.from}>${e.to}:${e.kind}`);
    expect(pairs).toContain('a.md>b.md:link');
    expect(pairs).toContain('a.md>c.md:tag');
    expect(pairs).toContain('b.md>c.md:tag');
    expect(pairs.filter((p) => p.startsWith('a.md>b.md'))).toHaveLength(1);
    expect(pairs.some((p) => p.includes('v0.md'))).toBe(false); // 'viewer' is on too many notes
  });

  it('stays readable at 200 notes: edges grow with the notes, not with their square', () => {
    const notes = Array.from({ length: 200 }, (_, i) => meta(`n${i}.md`, { tags: [`t${i % 40}`, 'viewer'], links: [`n${(i + 1) % 200}.md`] }));
    const g = buildGraph(notes);
    expect(g.nodes).toHaveLength(200);
    expect(g.edges.length).toBeLessThan(200 * 4);
  });
});
