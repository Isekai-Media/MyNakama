/** The generated index.md is a note BODY: every title in it is outside text (a viewer's display name) and must be
 *  Markdown-safe like every other body line (knowledge/markdownSafe.ts). Found live on 6bdb643: a viewer named
 *  "[[Index]] `$= dv.pages()` <script>x</script>" reached Index.md as a live wikilink, an inline Dataview query and a tag. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryStore } from './store.js';
import { MemoryIndex } from './search.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-index-safe-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

describe('the generated index', () => {
  it('lists a hostile note title as plain words: no live wikilink, Dataview query or tag', async () => {
    const store = new MemoryStore(dir, new MemoryIndex());
    await store.open();
    await store.create({ section: 'people', subject: '[[Index]] `$= dv.pages()` <script>x</script>', at: new Date('2026-11-04T07:00:00Z') } as never);
    const index = await readFile(join(dir, 'memory', 'index.md'), 'utf8');
    const entry = index.split('\n').find((l) => l.startsWith('- [[people/')) ?? '';
    const title = entry.replace(/^- \[\[[^\]]*\]\] /, '');
    expect(title).not.toContain('[[');
    expect(title).not.toContain('`$=');
    expect(title).not.toContain('<script>');
  });
});
