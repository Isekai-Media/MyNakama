/** One Memories card with tabs inside it, What I learned, Pillars and Days, and the folder. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const h = vi.hoisted(() => ({ tab: 'learned' as string, pick: vi.fn(), reveal: vi.fn(async () => ({ ok: true })) }));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), useState: (v: unknown) => (v === 'learned' ? [h.tab, h.pick] : [null, () => undefined]) }));
vi.mock('../../api/secondBrain.ts', () => ({ revealSecondBrain: h.reveal }));
vi.mock('./LearnedList.tsx', () => ({ LearnedList: function LearnedList() { return null; } }));
import { Btn, Card, Tabs } from '@nakama/kit';
import { LearnedList } from './LearnedList.tsx';
import { MEMORIES_TABS, MemoriesCard } from './MemoriesCard.tsx';
import { LEARNED_TITLE, MEMORIES_TITLE, OPEN_FOLDER } from './secondBrainLabels.ts';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children), ...elements(node.props?.aside)];
}
const Pillars = () => null;
const Days = () => null;
const card = () => MemoriesCard({ pillars: <Pillars />, days: <Days />, loading: false }) as ReactElement<any>;
const src = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');

beforeEach(() => { h.tab = 'learned'; h.pick.mockReset(); h.reveal.mockClear(); });

it('one card titled Memories, with the three tabs in their set order', () => {
  expect(card().type).toBe(Card);
  expect(card().props.title).toBe(MEMORIES_TITLE);
  expect(MEMORIES_TITLE).toBe('Memories');
  expect(MEMORIES_TABS.map((t) => t.label)).toEqual([LEARNED_TITLE, 'Pillars', 'Days']);
  expect(LEARNED_TITLE).toBe('What I learned');
  const tabs = elements(card()).find((n) => n.type === Tabs)!;
  expect(tabs.props.items).toBe(MEMORIES_TABS);
  tabs.props.onPick('days');
  expect(h.pick).toHaveBeenCalledWith('days');
});

it.each([
  ['learned', LearnedList],
  ['pillars', Pillars],
  ['days', Days],
] as const)('the %s tab shows its own view, and only that one', (tab, View) => {
  h.tab = tab;
  const nodes = elements(card());
  for (const other of [LearnedList, Pillars, Days]) expect(nodes.some((n) => n.type === other)).toBe(other === View);
});

it('keeps the open-folder button, in the card\'s header, and a press opens the folder', () => {
  const open = elements(card()).find((n) => n.type === Btn && n.props.children === OPEN_FOLDER)!;
  open.props.onClick();
  expect(h.reveal).toHaveBeenCalledTimes(1);
});

it('the Second brain tab is General, then the Memories card; Pillars and Days are no longer cards of their own', () => {
  const tab = src('./NotesTab.tsx');
  expect(tab).toMatch(/<GeneralCard \/>\s*<MemoriesCard/);
  expect(tab).not.toContain('id="memory.notes.pillars"');
  expect(tab).not.toContain('id="memory.notes.days"');
  expect(tab).not.toContain('<LearnedCard');
});
