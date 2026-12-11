/**
 * The Movement tab, top to bottom (energy and range on top as filters): the movement settings,
 * then one Stream events section, then the moves, filtered by the energy stop (All, or the moves that energy draws on).
 */
import { describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { Btn, Collapsible } from '@nakama/kit';
vi.mock('../../../lib/daemon.ts', () => ({ daemonHttpUrl: (p: string) => p }));
import { MoveList, MovementsLayout, QuickToggles, type MovementsLayoutProps } from './MovementsTab.tsx';
import { MovementSection } from '../MovementSection.tsx';
import { TestPanel } from '../TestPanel.tsx';
import { moveFilterView, movementGroups, STUDIO_COPY } from '../../../lib/companionStudio.ts';
import { NOTHING } from '../../../lib/previewBridge.ts';
import type { PreviewBridge } from '../usePreviewBridge.ts';
import type { SpeciesDetail } from '../../../api/species.ts';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
const text = (node: any): string => (typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(text).join('') : node?.props ? text(node.props.children) : '');

const detail: SpeciesDetail = {
  id: 'pup', propId: 'fixture-pup', name: 'Pup', family: 'quadruped', birth: null, thumbRel: null, description: null,
  model: { file: 'prop.glb', bytes: 1024, rig: 'v3', bodyLengthM: 0.45, heightPx: 240 },
  movements: [
    { name: 'stand', kind: 'stay', loop: true }, { name: 'sleep', kind: 'stay', loop: true },
    { name: 'tail_flick', kind: 'move', loop: false }, { name: 'zoomies', kind: 'move', loop: false },
    { name: 'stand_to_sit', kind: 'change', loop: false },
  ],
  defaultClip: 'stand', voices: [], effects: [],
};
const layout = (over: Partial<MovementsLayoutProps> = {}) => MovementsLayout({
  detail, noCompanions: false, bridge: { can: { ...NOTHING, play: true }, play: () => undefined } as unknown as PreviewBridge,
  streamer: true, persona: undefined, voice: undefined, testing: { speak: false, onSpeak: () => undefined },
  level: 'calm', range: 'everywhere', moves: { names: new Set(['stand', 'tail_flick']), by: 'moods' }, onAll: () => undefined, ...over,
}) as ReactElement<any>;

describe('the order: settings, then stream events, then the moves', () => {
  it('on the streamer profile: the quick switches (the fourth wall first), Movement settings, Stream events, the moves', () => {
    const kids = (layout().props.children as unknown[]).filter(Boolean) as ReactElement<any>[];
    expect(kids.map((k) => k.type)).toEqual([QuickToggles, MovementSection, TestPanel, MoveList]);
  });

  it('on the desktop profile there is no Stream events section', () => {
    const kids = (layout({ streamer: false }).props.children as unknown[]).filter(Boolean) as ReactElement<any>[];
    expect(kids.map((k) => k.type)).toEqual([QuickToggles, MovementSection, MoveList]);
  });

  it('the energy control carries the All stop, on when the filter is All, and hands a pick up', () => {
    const onAll = vi.fn();
    const section = (level: MovementsLayoutProps['level']) => elements(layout({ level, onAll })).find((n) => n.type === MovementSection)!;
    expect(section('all').props.all.on).toBe(true);
    expect(section('hyper').props.all.on).toBe(false);
    section('calm').props.all.onChange(true);
    expect(onAll).toHaveBeenCalledWith(true);
  });

  it('the settings come before the companion is read; the moves say it is being read', () => {
    const nodes = elements(layout({ detail: null }));
    expect(nodes.some((n) => n.type === MovementSection)).toBe(true);
    expect(nodes.some((n) => n.type === MoveList)).toBe(false);
  });
});

describe('the filter', () => {
  it('All: no filter, every group with its count', () => {
    const view = moveFilterView('all', 'everywhere', { names: new Set(['stand']), by: 'moods' });
    expect(view.keep).toBeNull();
    expect(movementGroups(detail.movements, view.keep).map((g) => [g.kind, g.items.length])).toEqual([['stay', 2], ['move', 2], ['change', 1]]);
  });

  it('a level keeps what it draws on and hides a group it never uses, counting what is shown', () => {
    const view = moveFilterView('calm', 'everywhere', { names: new Set(['stand', 'tail_flick']), by: 'moods' });
    expect(movementGroups(detail.movements, view.keep).map((g) => [g.kind, g.items.map((m) => m.name)])).toEqual([['stay', ['stand']], ['move', ['tail_flick']]]);
    expect(view.line).toMatch(/Calm/);
  });

  it('a range on an unlabelled companion says plainly that it does not change the moves; a labelled one says nothing', () => {
    expect(moveFilterView('calm', 'ground', { names: new Set(), by: 'moods' }).line).toContain(STUDIO_COPY.rangeNotMoves);
    expect(moveFilterView('calm', 'everywhere', { names: new Set(), by: 'moods' }).line).not.toContain(STUDIO_COPY.rangeNotMoves);
    expect(moveFilterView('calm', 'ground', { names: new Set(), by: 'labels' }).line).not.toContain(STUDIO_COPY.rangeNotMoves);
  });

  it('while reading, or when the file cannot be read, every move shows and the line says why', () => {
    expect(moveFilterView('calm', 'everywhere', undefined)).toEqual({ keep: null, line: STUDIO_COPY.movesReading });
    expect(moveFilterView('calm', 'everywhere', null)).toEqual({ keep: null, line: STUDIO_COPY.movesUnread });
  });
});

describe('the moves list', () => {
  const list = (keep: ReadonlySet<string> | null, canPlay = true, onPlay = vi.fn()) => elements(MoveList({ detail, canPlay, onPlay, view: { keep, line: 'a line' } }));

  it('one kit section per group shown, titled with its count; a level shows only its moves', () => {
    const nodes = list(new Set(['stand', 'tail_flick']));
    const sections = nodes.filter((n) => n.type === Collapsible);
    expect(sections.map((s) => s.props.id)).toEqual(['movements.clips.stay', 'movements.clips.move']);
    expect(sections.map((s) => text(s.props.title))).toEqual(['Stays 1', 'Moves 1']);
    expect(nodes.filter((n) => n.type === Btn).map(text)).toEqual(['Stand', 'Tail flick']);
  });

  it('a move plays on the preview when it can; when it cannot, the buttons are off and the page says why', () => {
    const onPlay = vi.fn();
    const on = list(null, true, onPlay).filter((n) => n.type === Btn);
    on[2]!.props.onClick();
    expect(onPlay).toHaveBeenCalledWith('tail_flick');
    const off = list(null, false);
    expect(off.filter((n) => n.type === Btn).every((b) => b.props.disabled)).toBe(true);
    expect(off.some((n) => text(n) === STUDIO_COPY.playSoon)).toBe(true);
  });

  it('the move it rests in is marked, and the line says so', () => {
    const nodes = list(null);
    expect(nodes.filter((n) => n.type === Btn).filter((b) => b.props.icon).map(text)).toEqual(['Stand']);
    expect(nodes.some((n) => text(n).includes(STUDIO_COPY.restsIn))).toBe(true);
  });

  it('a kept clip shows its base row (the dragon\'s spin reads as tail_chase), on the label and the hover; the press plays its own name', () => {
    const onPlay = vi.fn();
    const withSpin: SpeciesDetail = { ...detail, movements: [...detail.movements, { name: 'spin', kind: 'move', loop: false }] };
    const nodes = elements(MoveList({ detail: withSpin, canPlay: true, onPlay, view: { keep: null, line: '' }, rows: new Map([['spin', 'tail_chase']]) }));
    const spin = nodes.filter((n) => n.type === Btn).find((b) => b.props.title.startsWith('spin'))!;
    expect(text(spin)).toBe('Spin · Tail chase');
    expect(spin.props.title).toBe('spin (the base row tail_chase)');
    spin.props.onClick();
    expect(onPlay).toHaveBeenCalledWith('spin');
    expect(nodes.filter((n) => n.type === Btn).filter((b) => b.props.title !== spin.props.title).every((b) => !text(b).includes('·'))).toBe(true);
  });

  it('the layout hands the companion\'s base rows to the moves list', () => {
    const rows = new Map([['tail_flick', 'tail_chase']]);
    expect(elements(layout({ rows })).find((n) => n.type === MoveList)!.props.rows).toBe(rows);
  });

  it('a package with no movements says so', () => {
    expect(text(MoveList({ detail: { ...detail, movements: [] }, canPlay: true, onPlay: () => undefined, view: { keep: null, line: '' } }))).toBe(STUDIO_COPY.noMovements);
  });
});

describe('a level with no moves', () => {
  it('a labelled stand-in whose chosen set holds no clip: one line, "No moves for this energy.", in place of the heading', () => {
    const moves = { names: new Set<string>(), by: 'labels' as const };
    const view = moveFilterView('calm', 'everywhere', moves);
    const nodes = elements(MoveList({ detail, canPlay: true, onPlay: () => undefined, view }));
    const lines = nodes.filter((n) => n.type === 'p').map(text);
    expect(lines).toContain('No moves for this energy.');
    expect(lines).not.toContain(view.line);
    expect(nodes.some((n) => n.type === Collapsible)).toBe(false);
  });
});
