/** The local full-text index: plain code, updated on every write. */
import { describe, expect, it } from 'vitest';
import { MemoryIndex, tokenize } from './search.js';

const note = (path: string, title: string, body: string, tags: string[] = []) => ({ path, title, body, tags });

describe('tokenize', () => {
  it('lowercases, splits on anything not a letter or digit, keeps accents, drops one-letter words', () => {
    expect(tokenize('Café NIGHTS, a 2-hour stream!')).toEqual(['café', 'nights', 'hour', 'stream']);
  });
});

describe('MemoryIndex', () => {
  const build = () => {
    const i = new MemoryIndex();
    i.upsert(note('people/sam.md', 'Sam', 'Talked about the summit and coffee.', ['friend']));
    i.upsert(note('games/celeste.md', 'Celeste', 'Sam loves the summit level.'));
    i.upsert(note('topics/coffee.md', 'Coffee', 'Pour-over in the morning.', ['morning']));
    return i;
  };

  it('every word must match; a title hit ranks above a body hit', () => {
    expect(build().search('sam summit').map((h) => h.path)).toEqual(['people/sam.md', 'games/celeste.md']);
  });

  it('the last word matches as a prefix while typing', () => {
    expect(build().search('coff').map((h) => h.path)).toEqual(['topics/coffee.md', 'people/sam.md']);
  });

  it('tags count', () => {
    expect(build().search('friend').map((h) => h.path)).toEqual(['people/sam.md']);
  });

  it('a hit carries a short snippet around the first matching word', () => {
    const [hit] = build().search('pour');
    expect(hit!.snippet).toContain('Pour-over');
  });

  it('upsert replaces a note\'s words and remove drops them (incremental, no rebuild)', () => {
    const i = build();
    i.upsert(note('topics/coffee.md', 'Coffee', 'Tea now.'));
    expect(i.search('pour')).toEqual([]);
    i.remove('people/sam.md');
    expect(i.search('sam').map((h) => h.path)).toEqual(['games/celeste.md']);
  });

  it('an empty query finds nothing; results are capped', () => {
    const i = build();
    expect(i.search('   ')).toEqual([]);
    expect(i.search('the', 1)).toHaveLength(1);
  });
});
