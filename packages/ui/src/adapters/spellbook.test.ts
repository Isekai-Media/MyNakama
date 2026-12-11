/** The Spellbook tab's adapter: the daemon's book (or why there is none) as the tab's index, chapters and states. */
import { describe, expect, it } from 'vitest';
import { SPELLBOOK_CHAPTERS } from '@nakama/contracts/spellbook';
import { SPELLBOOK_COPY, spellbookView } from './spellbook.ts';
import { spellbookFixture } from './fixtures/spellbook.ts';

const book = spellbookFixture();
const flier = spellbookFixture({ id: 'dragon', name: 'Dragon', flies: true });

describe('the book', () => {
  it('the index is one row per chapter, in the book’s order, each with its overview and its page count', () => {
    const v = spellbookView('fox', { state: 'book', book });
    if (v.kind !== 'book') throw new Error(v.kind);
    expect(v.title).toBe("Fox's Spellbook");
    expect(v.index.map((r) => r.id)).toEqual(SPELLBOOK_CHAPTERS.map((c) => c.id));
    expect(v.index[0]).toMatchObject({ title: 'Movement', icon: 'paw', detail: 'What the Movement chapter holds.', pages: '2 pages' });
    expect(v.index[2]!.pages).toBe('1 page');
    expect(new Set(v.index.map((r) => r.icon)).size).toBe(v.index.length);
  });

  it('a chapter keeps its pages in order, each with its command lines as the daemon wrote them', () => {
    const v = spellbookView('fox', { state: 'book', book });
    if (v.kind !== 'book') throw new Error(v.kind);
    const movement = v.chapters.find((c) => c.id === 'movement')!;
    expect(movement.pages.map((p) => p.title)).toEqual(['Energy: how lively it is', 'On the ground: resting and going']);
    expect(movement.pages[0]!.commands).toEqual(['SKILL energy idle', 'SKILL energy hyper']);
    expect(v.chapters.find((c) => c.id === 'dances')!.pages[1]!.commands).toEqual([]);
  });

  it('a companion that does not fly has no flying page; a flier has it, after the ground pages', () => {
    const titles = (b: typeof book) => {
      const v = spellbookView(b.companion.id, { state: 'book', book: b });
      if (v.kind !== 'book') throw new Error(v.kind);
      return v.chapters.flatMap((c) => c.pages.map((p) => p.title));
    };
    expect(titles(book)).not.toContain('In the air');
    const air = titles(flier);
    expect(air).toContain('In the air');
    expect(air.indexOf('In the air')).toBe(air.indexOf('On the ground: resting and going') + 1);
  });
});

describe('the plain states', () => {
  it('no companion in the Studio: says so, and reads nothing', () => {
    expect(spellbookView(null, undefined)).toMatchObject({ kind: 'state', status: 'no-companion', title: SPELLBOOK_COPY.noCompanion.title });
  });
  it('while the book is read, or the book in hand is the companion’s before a switch: reading', () => {
    expect(spellbookView('fox', undefined)).toMatchObject({ kind: 'state', status: 'reading' });
    expect(spellbookView(undefined, undefined)).toMatchObject({ kind: 'state', status: 'reading' });
    expect(spellbookView('dragon', { state: 'book', book })).toMatchObject({ kind: 'state', status: 'reading' });
  });
  it('the daemon away: unavailable; the daemon with no book (404, or a book with no chapters): no book', () => {
    expect(spellbookView('fox', { state: 'unavailable' })).toMatchObject({ kind: 'state', status: 'unavailable', title: SPELLBOOK_COPY.unavailable.title });
    expect(spellbookView('fox', { state: 'none' })).toMatchObject({ kind: 'state', status: 'no-book', title: SPELLBOOK_COPY.noBook.title });
    expect(spellbookView('fox', { state: 'book', book: { ...book, chapters: [] } })).toMatchObject({ kind: 'state', status: 'no-book' });
  });
});

describe('a chapter locked by connection health', () => {
  it('a locked page offers no command line, says why first, and is marked locked with the reason', () => {
    const lockedBook = { ...book, chapters: book.chapters.map((c) => c.id !== 'app' ? c : { ...c, pages: [{
      title: 'OBS', text: ['Locked: OBS is not connected.', '• `look`: looks at the scene'], locked: { connector: 'obs' as const, why: 'OBS is not connected', agent: 'SKILL look' },
    }] }) };
    const v = spellbookView('fox', { state: 'book', book: lockedBook });
    if (v.kind !== 'book') throw new Error(v.kind);
    const page = v.chapters.find((c) => c.id === 'app')!.pages[0]!;
    expect(page.commands).toEqual([]);
    expect(page.locked).toBe('OBS is not connected');
    expect(page.text[0]).toBe('Locked: OBS is not connected.');
    expect(v.chapters.find((c) => c.id === 'movement')!.pages[0]!.locked).toBeUndefined();
  });
});
