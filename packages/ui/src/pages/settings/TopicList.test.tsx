/** A topic opens in place: its header is the one click, its options render only while open. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const h = vi.hoisted(() => ({ snapshot: null as any, save: vi.fn() }));
vi.mock('../../store/settings.ts', () => ({ useSettings: (pick: (s: any) => unknown) => pick({ snapshot: h.snapshot, save: h.save }) }));
import { Card, RowGroup } from '@nakama/kit';
import { TopicList } from './TopicList.tsx';
import { CompanionBasics, type SettingsTopic } from './topics.ts';
import { SizeRow } from './rows/SizeRow.tsx';
import { QuietHoursRow } from './rows/QuietHoursRow.tsx';
import { BubbleFollowRow } from './rows/BubbleFollowRow.tsx';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
function One() { return null; }
function Two() { return null; }
const TOPICS: SettingsTopic[] = [
  { id: 'solo', icon: 'paw', title: 'Solo', sentence: 'One part.', parts: [{ id: 'one', title: 'One', Part: One }] },
  { id: 'pair', icon: 'mic', title: 'Pair', sentence: 'Two parts.', parts: [{ id: 'one', title: 'First', Part: One }, { id: 'two', title: 'Second', Part: Two }] },
];
const render = (open: readonly string[], onToggle = vi.fn()) => elements(TopicList({ topics: TOPICS, open, onToggle }));

beforeEach(() => { h.snapshot = { settings: { companion: { size: 1, quietHours: { enabled: false, start: '22:00', end: '08:00' } } } }; h.save.mockReset(); });

it('one card per topic, with its plain title and its one sentence, closed until opened', () => {
  const cards = render([]).filter((n) => n.type === Card);
  expect(cards.map((c) => [c.props.title, c.props.subtitle, c.props.open])).toEqual([['Solo', 'One part.', false], ['Pair', 'Two parts.', false]]);
  expect(render([]).some((n) => n.type === One || n.type === Two)).toBe(false);
});

it('an open topic shows its options in place; a lone part needs no heading, several get one each', () => {
  const nodes = render(['solo', 'pair']);
  expect(nodes.filter((n) => n.type === One)).toHaveLength(2);
  expect(nodes.filter((n) => n.type === Two)).toHaveLength(1);
  expect(nodes.filter((n) => n.type === RowGroup).map((g) => g.props.title)).toEqual(['First', 'Second']);
});

it('the header press hands the new state back for that topic', () => {
  const onToggle = vi.fn();
  render([], onToggle).filter((n) => n.type === Card)[1]!.props.onToggle(true);
  expect(onToggle).toHaveBeenCalledWith('pair', true);
});

it('the Companion topic carries Size, Quiet hours, and where bubbles sit', () => {
  const nodes = elements(CompanionBasics());
  const size = nodes.find((n) => n.type === SizeRow)!;
  const bubbles = nodes.find((n) => n.type === BubbleFollowRow)!;
  expect(nodes.some((n) => n.type === QuietHoursRow)).toBe(true);
  size.props.save({ size: 1.5 });
  bubbles.props.save({ bubbleFollow: false });
  expect(h.save).toHaveBeenCalledWith({ companion: { size: 1.5 } });
  expect(h.save).toHaveBeenCalledWith({ companion: { bubbleFollow: false } });
});
