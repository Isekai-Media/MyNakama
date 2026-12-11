/**
 * The Spellbook tab: the selected companion's book, read only, laid out as the Grimoire
 * is: an index of chapters, a jump to one, its pages in order, each page's command lines plain and copyable.
 */
import { describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { BookPage, Btn, EmptyState, ListRow } from '@nakama/kit';
vi.mock('../../../lib/daemon.ts', () => ({ daemonHttpUrl: (p: string) => p }));
import { SpellbookBook, type SpellbookBookProps } from './SpellbookTab.tsx';
import { spellbookView } from '../../../adapters/spellbook.ts';
import { spellbookFixture } from '../../../adapters/fixtures/spellbook.ts';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
const text = (node: any): string => (typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(text).join('') : node?.props ? text(node.props.children) : '');

const view = (flies = false) => spellbookView(flies ? 'dragon' : 'fox', { state: 'book', book: spellbookFixture(flies ? { id: 'dragon', name: 'Dragon', flies } : {}) });
const of = (over: Partial<SpellbookBookProps> = {}) =>
  elements(SpellbookBook({ view: view(), chapter: null, onChapter: () => undefined, onCopy: () => undefined, copied: null, ...over }));

describe('the index and the jump', () => {
  it('opens on the index: the book’s title and one row per chapter that opens it; no page yet', () => {
    const nodes = of();
    expect(text(nodes[0])).toContain("Fox's Spellbook");
    const rows = nodes.filter((n) => n.type === ListRow);
    expect(rows.map((r) => r.props.title)).toEqual(['Movement', 'Dances and alerts', 'Routines', 'Talking', 'The app']);
    expect(rows.every((r) => typeof r.props.onOpen === 'function')).toBe(true);
    expect(nodes.some((n) => n.type === BookPage)).toBe(false);
  });

  it('a row jumps to its chapter', () => {
    const onChapter = vi.fn();
    of({ onChapter }).filter((n) => n.type === ListRow)[3]!.props.onOpen();
    expect(onChapter).toHaveBeenCalledWith('talking');
  });

  it('a chapter shows its overview and its pages in order, with each page’s command lines and the copy', () => {
    const onCopy = vi.fn();
    const nodes = of({ chapter: 'movement', onCopy, copied: 'SKILL play sit' });
    expect(text(nodes[0])).toContain('What the Movement chapter holds.');
    const pages = nodes.filter((n) => n.type === BookPage);
    expect(pages.map((p) => p.props.title)).toEqual(['Energy: how lively it is', 'On the ground: resting and going']);
    expect(pages[0]!.props.commands).toEqual(['SKILL energy idle', 'SKILL energy hyper']);
    expect(pages[1]!.props.copied).toBe('SKILL play sit');
    pages[0]!.props.onCopy('SKILL energy idle');
    expect(onCopy).toHaveBeenCalledWith('SKILL energy idle');
    expect(nodes.some((n) => n.type === ListRow)).toBe(false);
  });

  it('the Index button on a chapter jumps back to the index', () => {
    const onChapter = vi.fn();
    const back = of({ chapter: 'dances', onChapter }).find((n) => n.type === Btn && text(n).includes('Index'))!;
    back.props.onClick();
    expect(onChapter).toHaveBeenCalledWith(null);
  });

  it('a chapter the book does not have shows the index', () => {
    expect(of({ chapter: 'nope' as never }).filter((n) => n.type === ListRow)).toHaveLength(5);
  });

  it('a non-flier’s Movement chapter has no flying page; a flier’s has “In the air”', () => {
    const titles = (flies: boolean) => of({ view: view(flies), chapter: 'movement' }).filter((n) => n.type === BookPage).map((p) => p.props.title);
    expect(titles(false)).not.toContain('In the air');
    expect(titles(true)).toContain('In the air');
  });
});

describe('the plain states', () => {
  it.each([
    ['no companion selected', spellbookView(null, undefined)],
    ['the daemon unreachable', spellbookView('fox', { state: 'unavailable' })],
    ['no book', spellbookView('fox', { state: 'none' })],
    ['reading', spellbookView('fox', undefined)],
  ])('%s: one empty state with its words, no index and no page', (_name, v) => {
    const nodes = of({ view: v });
    const empty = nodes.filter((n) => n.type === EmptyState);
    expect(empty).toHaveLength(1);
    if (v.kind !== 'state') throw new Error(v.kind);
    expect(empty[0]!.props.title).toBe(v.title);
    expect(nodes.some((n) => n.type === ListRow || n.type === BookPage)).toBe(false);
  });
});

describe('a chapter locked by connection health', () => {
  it('a locked page shows "locked" in its title and its reason first, and offers no command line', () => {
    const b = spellbookFixture();
    const locked = { ...b, chapters: b.chapters.map((c) => c.id !== 'app' ? c : { ...c, pages: [{ title: 'OBS', text: ['Locked: OBS is not connected.'], locked: { connector: 'obs' as const, why: 'OBS is not connected', agent: 'SKILL look' } }] }) };
    const page = of({ view: spellbookView('fox', { state: 'book', book: locked }), chapter: 'app' }).find((n) => n.type === BookPage)!;
    expect(page.props.title).toBe('OBS · locked');
    expect(page.props.text[0]).toBe('Locked: OBS is not connected.');
    expect(page.props.commands).toEqual([]);
  });
});
