/** Settings → Load times: the list shows each source's latest run or the empty word, and the refresh button. */
import { expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { Card } from '@nakama/kit';
import { LOAD_TIMES_FAILED, LOAD_TIMES_SENTENCE, LoadTimesList } from './LoadTimesPanel.tsx';
import { loadTimesView, NOT_REPORTED } from './loadTimes.ts';
import { SETTINGS_PANELS } from './registry.ts';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  if (typeof node.type === 'function') return [node, ...elements(node.type(node.props))];
  return [node, ...elements(node.props?.children)];
}
const text = (n: ReactElement<any>): string => [n.props?.children].flat().filter((c) => typeof c === 'string' || typeof c === 'number').join('');
const all = (tree: ReactElement<any>) => elements(tree).map(text);

const snap = {
  v: 1 as const,
  sources: {
    shell: [{ run: 's', startEpochMs: 1, totalMs: 2_400, cache: null, steps: [{ step: 'daemon.healthy', startEpochMs: 1, durationMs: 2_100 }] }],
    daemon: [], overlay: [], studio: [],
  },
};

it('shows the latest run of a source that reported, and the empty word for the others', () => {
  const texts = all(LoadTimesList({ view: loadTimesView(snap), failed: false, busy: false, onRefresh: () => {} }));
  expect(texts).toContain(LOAD_TIMES_SENTENCE);
  expect(texts).toContain('daemon.healthy');
  expect(texts).toContain('2.1 s');
  expect(texts.filter((t) => t === NOT_REPORTED)).toHaveLength(3);
  expect(texts).not.toContain(LOAD_TIMES_FAILED);
});

it('says when the times could not be read, and reads again on the button', () => {
  const onRefresh = vi.fn();
  const tree = LoadTimesList({ view: loadTimesView(null), failed: true, busy: false, onRefresh });
  expect(all(tree)).toContain(LOAD_TIMES_FAILED);
  elements(tree).find((n) => n.type === 'button')!.props.onClick();
  expect(onRefresh).toHaveBeenCalledOnce();
});

it('is a Settings row with a plain title and one sentence', () => {
  const row = SETTINGS_PANELS.find((p) => p.id === 'loadTimes');
  expect(row?.title).toBe('Load times');
  expect(LOAD_TIMES_SENTENCE.split(/[.!?](\s|$)/).filter((s) => s && s.trim())).toHaveLength(1);
});

it('renders exact step endpoints and expandable retained runs', () => {
  const snapshot = { ...snap, sources: { ...snap.sources, shell: [...snap.sources.shell, ...snap.sources.shell] } };
  const tree = LoadTimesList({ view: loadTimesView(snapshot), failed: false, busy: false, onRefresh: () => {} });
  const texts = all(tree);
  expect(texts).toContain('Start (UTC)');
  expect(texts).toContain('End (UTC)');
  expect(texts).toContain('1970-01-01T00:00:02.101Z');
  // The panel's own disclosures: the retained runs, and the run inside. They are counted in what the panel hands its
  // card, not in the card's markup: the kit's base card is itself a folding section (test round 2026-11-23, F7).
  expect(tree.type).toBe(Card);
  expect(elements(tree.props.children).filter((n) => n.type === 'details')).toHaveLength(2);
  expect(elements(tree).filter((n) => n.type === 'details')).toHaveLength(3); // the card's own fold, and those two
});
