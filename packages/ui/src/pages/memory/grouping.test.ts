/** The Memories page's grouping: by domain with counts, a date filter, and search, in one bar. */
import { describe, expect, it } from 'vitest';
import { CATEGORY_LABELS, DATE_FILTERS, groupByCategory, visibleNotes, type MemoryCategory } from './grouping.ts';
import type { MemoryNoteMeta } from '../../api/memory.ts';

const note = (path: string, category: MemoryCategory, updated: string | null, title = path): MemoryNoteMeta =>
  ({ path, title, category, updated, created: null, tags: [], links: [], firstLine: '' });
const NOW = new Date('2026-10-16T12:00:00Z');

describe('the domains', () => {
  it('every domain in a fixed order, with its count, newest first inside', () => {
    const groups = groupByCategory([
      note('people/sam.md', 'people', '2026-10-01T00:00:00Z'),
      note('people/mo.md', 'people', '2026-10-15T00:00:00Z'),
      note('games/hades.md', 'games', null),
    ]);
    expect(groups.map((g) => [g.category, g.count])).toEqual([['people', 2], ['games', 1], ['topics', 0], ['health', 0], ['work', 0], ['log', 0]]);
    expect(groups[0]!.notes.map((n) => n.path)).toEqual(['people/mo.md', 'people/sam.md']);
    expect(CATEGORY_LABELS.log).toBe('Days');
  });
});

describe('the one bar', () => {
  const notes = [
    note('people/sam.md', 'people', '2026-10-16T08:00:00Z'),
    note('games/hades.md', 'games', '2026-10-02T00:00:00Z'),
    note('topics/tea.md', 'topics', '2025-12-01T00:00:00Z'),
    note('first-meeting.md', 'topics', null),
  ];

  it('the date filter keeps notes from that window; a note with no date shows only for any time', () => {
    expect(DATE_FILTERS.map((d) => d.id)).toEqual(['any', 'week', 'month', 'year']);
    expect(visibleNotes(notes, { date: 'any', hits: null }, NOW)).toHaveLength(4);
    expect(visibleNotes(notes, { date: 'week', hits: null }, NOW).map((n) => n.path)).toEqual(['people/sam.md']);
    expect(visibleNotes(notes, { date: 'month', hits: null }, NOW).map((n) => n.path)).toEqual(['people/sam.md', 'games/hades.md']);
    expect(visibleNotes(notes, { date: 'year', hits: null }, NOW)).toHaveLength(2);
  });

  it('a search narrows to its hits, and the date filter still applies', () => {
    expect(visibleNotes(notes, { date: 'any', hits: ['topics/tea.md', 'people/sam.md'] }, NOW).map((n) => n.path)).toEqual(['people/sam.md', 'topics/tea.md']);
    expect(visibleNotes(notes, { date: 'week', hits: ['topics/tea.md'] }, NOW)).toEqual([]);
  });
});
