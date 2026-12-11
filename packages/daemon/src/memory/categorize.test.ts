/** Every note gets a domain and tags by rules (no model): the folder first, then plain keywords;
 *  tags from the platform, the names the companion already knows, and words that keep coming back. */
import { describe, expect, it } from 'vitest';
import { MEMORY_CATEGORIES, categoryOf, firstLine, noteLinks, ruleTags } from './categorize.js';

describe('the domain', () => {
  it('the five domains, plus the days', () => {
    expect(MEMORY_CATEGORIES).toEqual(['people', 'games', 'topics', 'health', 'work', 'log']);
  });

  it('a category the note already carries wins; then its folder', () => {
    expect(categoryOf({ path: 'topics/tea.md', title: 'Tea', tags: [], body: '', category: 'health' })).toBe('health');
    expect(categoryOf({ path: 'games/hades.md', title: 'Hades', tags: [], body: '' })).toBe('games');
    expect(categoryOf({ path: 'people/viewers/twitch/mo.md', title: 'Mo', tags: [], body: '' })).toBe('people');
    expect(categoryOf({ path: 'topics/x.md', title: 'X', tags: [], body: '', category: 'nonsense' })).toBe('topics');
  });

  it('a note outside the folders goes by plain keywords, else topics', () => {
    expect(categoryOf({ path: 'notes/a.md', title: 'Ranked night', tags: [], body: 'we played the game until the boss fell' })).toBe('games');
    expect(categoryOf({ path: 'notes/b.md', title: 'Rest', tags: [], body: 'slept badly, headache, drank water' })).toBe('health');
    expect(categoryOf({ path: 'notes/c.md', title: 'Deadline', tags: [], body: 'meeting about the project at work' })).toBe('work');
    expect(categoryOf({ path: 'first-meeting.md', title: 'The first meeting', tags: [], body: 'what should I call you' })).toBe('topics');
  });
});

describe('the tags', () => {
  it('keeps the tags it has, adds the platform, the names it knows, and recurring words', () => {
    const tags = ruleTags(
      {
        path: 'people/viewers/twitch/mo.md',
        title: 'Mo',
        tags: ['viewer'],
        body: 'Mo talked about Hades again. Hades runs, Hades builds, speedrun speedrun speedrun.',
      },
      { names: ['Hades', 'Sam'] },
    );
    expect(tags).toContain('viewer');
    expect(tags).toContain('twitch');
    expect(tags).toContain('hades');
    expect(tags).toContain('speedrun');
    expect(tags).not.toContain('sam'); // not mentioned
    expect(tags).toEqual([...new Set(tags)]);
  });

  it('never more than a handful, never filler words', () => {
    const body = 'the the the and and and with with with ' + Array.from({ length: 12 }, (_, i) => `word${i} word${i} word${i}`).join(' ');
    const tags = ruleTags({ path: 'topics/x.md', title: 'X', tags: [], body }, { names: [] });
    expect(tags.length).toBeLessThanOrEqual(6);
    for (const filler of ['the', 'and', 'with']) expect(tags).not.toContain(filler);
  });
});

describe('what the map and the list show', () => {
  it('the first line is the first plain sentence, not a heading or a link list', () => {
    expect(firstLine('# Title\n\n- 2026-10-16: Chatted twice.\n\n## Links\n- [[people/sam]]')).toBe('2026-10-16: Chatted twice.');
    expect(firstLine('')).toBe('');
  });

  it('wikilinks become note paths', () => {
    expect(noteLinks('see [[people/sam]] and [[games/hades|Hades]] and [[people/sam]]')).toEqual(['people/sam.md', 'games/hades.md']);
  });
});
