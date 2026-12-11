/** The Memories page: the domains with counts, one bar (search, dates, list or map), a note opening in
 *  place, and the customer's two writes, each confirmed first. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const h = vi.hoisted(() => ({
  state: [] as any[], slot: 0, effects: [] as Array<() => unknown>, visible: true,
  tree: vi.fn(), note: vi.fn(), search: vi.fn(), move: vi.fn(), del: vi.fn(),
}));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()),
  useState: (initial: any) => { const i = h.slot++; if (!(i in h.state)) h.state[i] = initial; return [h.state[i], (v: any) => { h.state[i] = typeof v === 'function' ? v(h.state[i]) : v; }]; },
  useEffect: (fn: () => unknown) => { h.effects.push(fn); },
}));
vi.mock('../../api/memory.ts', () => ({ getMemoryTree: h.tree, getMemoryNote: h.note, searchMemory: h.search, setNoteCategory: h.move, deleteNote: h.del }));
vi.mock('../../hooks/usePageVisible.ts', () => ({ usePageVisible: () => h.visible }));
vi.mock('./MemoryMap.tsx', () => ({ MemoryMap: function MemoryMap() { return null; } }));
import { MemoriesPanel, MEMORIES_SENTENCE, NOTEBOOK_NOTE_LINE, WRITES_SENTENCE, inNotebook } from './MemoriesPanel.tsx';
import { MemoryMap } from './MemoryMap.tsx';
import { Card, Collapsible } from '@nakama/kit';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  if (typeof node.type === 'function' && node.type !== MemoryMap) return [node, ...elements(node.type(node.props))];
  return [node, ...elements(node.props?.children)];
}
const text = (n: ReactElement<any>): string => [n.props?.children].flat().filter((c) => typeof c === 'string' || typeof c === 'number').join('');
function render() { h.slot = 0; return elements(MemoriesPanel()); }
const button = (label: string | RegExp) => render().find((n) => n.type === 'button' && (typeof label === 'string' ? text(n) === label : label.test(text(n))));
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

const meta = (path: string, title: string, category: string) => ({ path, title, category, tags: [], updated: '2026-10-16T08:00:00Z', created: null, links: [], firstLine: '' });

beforeEach(async () => {
  h.state = []; h.effects = []; h.visible = true;
  h.tree.mockReset().mockResolvedValue({ notes: [meta('people/sam.md', 'Sam', 'people'), meta('games/hades.md', 'Hades', 'games')] });
  h.note.mockReset().mockResolvedValue({ ...meta('people/sam.md', 'Sam', 'people'), body: 'Loves tea.' });
  h.search.mockReset().mockResolvedValue({ hits: [{ path: 'games/hades.md', title: 'Hades', score: 3, snippet: '' }] });
  h.move.mockReset().mockResolvedValue({ path: 'people/sam.md', category: 'health' });
  h.del.mockReset().mockResolvedValue({ deleted: 'people/sam.md' });
  render(); h.effects[0]!();
  await vi.waitFor(() => expect(h.tree).toHaveBeenCalled());
  await flush();
});

it('one plain sentence on what it is, one on the two things the customer can do', () => {
  expect(MEMORIES_SENTENCE).toMatch(/never leave/);
  expect(WRITES_SENTENCE).toMatch(/ask/);
  const nodes = render();
  expect(nodes.some((n) => text(n) === MEMORIES_SENTENCE)).toBe(true);
  expect(nodes.some((n) => text(n) === WRITES_SENTENCE)).toBe(true);
  expect(nodes.some((n) => n.type === 'textarea' || n.props?.contentEditable)).toBe(false);
});

it('groups by domain with counts, and the bar holds search, the dates and list or map', () => {
  const nodes = render();
  // Each list is a section that folds by itself inside the card, remembered under its own id (test round F10).
  const lists = nodes.filter((n) => n.type === Collapsible);
  expect(lists.map((n) => [n.props.title, n.props.aside, n.props.id]).slice(0, 2)).toEqual([['People', '1', 'memory.notes.people'], ['Games', '1', 'memory.notes.games']]);
  expect(lists.length).toBeGreaterThanOrEqual(5);
  expect(nodes.find((n) => n.type === Card && n.props.title === 'What it remembers')!.props.id).toBe('memory.notes');
  const bar = nodes.find((n) => n.props?.role === 'search')!;
  const inBar = elements(bar.props.children);
  expect(inBar.some((n) => n.type === 'input' && n.props.type === 'search')).toBe(true);
  expect(inBar.some((n) => n.type === 'select' && n.props['aria-label'] === 'When')).toBe(true);
  expect(inBar.some((n) => n.type === 'button' && text(n) === 'Map')).toBe(true);
});

it('a note opens in place as text', async () => {
  await button('Sam')!.props.onClick();
  expect(h.note).toHaveBeenCalledWith('people/sam.md');
  expect(render().some((n) => text(n) === 'Loves tea.')).toBe(true);
});

// Test round 2026-11-23, F11: what the companion writes in its notebook is listed in the list its kind names; it is
// the notebook's to change, so the Notes tab offers no Move and no Delete on it.
it('a note from the companion\'s notebook sits in its list, opens as text, and is changed on the Notebook tab only', async () => {
  h.tree.mockResolvedValue({ notes: [meta('people/sam.md', 'Sam', 'people'), meta('notebook/people/ada.md', 'Ada', 'people')] });
  h.note.mockResolvedValue({ ...meta('notebook/people/ada.md', 'Ada', 'people'), body: 'New this stream.' });
  h.state = []; h.effects = []; render(); h.effects[0]!();
  await flush();
  expect(render().find((n) => n.type === Collapsible && n.props.title === 'People')!.props.aside).toBe('2');
  await button('Ada')!.props.onClick();
  expect(h.note).toHaveBeenCalledWith('notebook/people/ada.md');
  const nodes = render();
  expect(nodes.some((n) => text(n) === 'New this stream.')).toBe(true);
  expect(nodes.some((n) => text(n) === NOTEBOOK_NOTE_LINE)).toBe(true);
  expect(button('Move')).toBeUndefined();
  expect(button('Delete')).toBeUndefined();
  expect(inNotebook('people/notebook.md')).toBe(false);
});

it('search narrows the groups', async () => {
  await render().find((n) => n.type === 'input')!.props.onChange({ target: { value: 'hades' } });
  await flush();
  expect(h.search).toHaveBeenCalledWith('hades');
  expect(button('Hades')).toBeTruthy();
  expect(button('Sam')).toBeUndefined();
});

it('moving a note to another group asks first, then saves it', async () => {
  await button('Sam')!.props.onClick();
  render().find((n) => n.type === 'select' && n.props['aria-label'] === 'Group')!.props.onChange({ target: { value: 'health' } });
  button('Move')!.props.onClick();
  expect(h.move).not.toHaveBeenCalled();
  expect(render().some((n) => /Move .*Sam.* to Health\?/.test(text(n)))).toBe(true);
  await button('Yes, move it')!.props.onClick();
  expect(h.move).toHaveBeenCalledWith('people/sam.md', 'health');
});

it('deleting a note asks first, then removes the file and the note from the page', async () => {
  await button('Sam')!.props.onClick();
  button('Delete')!.props.onClick();
  expect(h.del).not.toHaveBeenCalled();
  expect(render().some((n) => /removed from your computer/.test(text(n)))).toBe(true);
  await button('Yes, delete it')!.props.onClick();
  await flush();
  expect(h.del).toHaveBeenCalledWith('people/sam.md');
  expect(button('Sam')).toBeUndefined();
});

it('the map is drawn only when asked for', () => {
  expect(render().some((n) => n.type === MemoryMap)).toBe(false);
  button('Map')!.props.onClick();
  expect(render().some((n) => n.type === MemoryMap)).toBe(true);
});

it('renders nothing while the window is hidden', () => {
  h.visible = false;
  h.slot = 0;
  expect(MemoriesPanel()).toBeNull();
});
