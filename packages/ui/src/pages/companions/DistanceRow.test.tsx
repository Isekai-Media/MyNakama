/** The distance row (the distance axis, 2026-11-20): it lights the level the engine is actually at, lights nothing
 *  between stops, says so with no body, and a pick sends that level's stage name through the avatar command door. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { DISTANCE_NAMES } from '@nakama/contracts/skillBook';
const h = vi.hoisted(() => ({ settings: {} as Record<string, any>, sent: [] as unknown[] }));
vi.mock('../../store/settings.ts', () => ({ useSettings: (pick: (s: any) => unknown) => pick(h.settings) }));
vi.mock('../../api/avatar.ts', () => ({ postAvatarCommand: async (cmd: unknown) => { h.sent.push(cmd); return { ok: true, renderers: 1 }; } }));
import { DistanceRow } from './DistanceRow.tsx';
import { STUDIO_COPY } from '../../lib/companionStudio.ts';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  if (typeof node.type === 'function') return elements(node.type(node.props));
  return [node, ...elements(node.props?.children)];
}
const text = (node: any): string => (typeof node === 'string' ? node : Array.isArray(node) ? node.map(text).join('') : node?.props ? text(node.props.children) : '');
const radios = () => {
  const group = elements(DistanceRow()).find((n) => n.props?.role === 'radiogroup' && n.props['aria-label'] === STUDIO_COPY.distanceLabel)!;
  return elements(group.props.children).filter((n) => n.props?.role === 'radio');
};
const lit = () => radios().filter((r) => r.props['aria-checked']).map(text);
const all = () => text(elements(DistanceRow()).map((n) => (typeof n.props?.children === 'string' ? n.props.children : '')));
const live = (distance: unknown) => { h.settings = { snapshot: { settings: { companion: {} }, live: { energy: null, distance } } }; };

beforeEach(() => { h.sent = []; });

it('three stops beside the range: Default, Close-up, Far', () => {
  live({ level: 'default', connected: true });
  expect(radios().map(text)).toEqual(['Default', 'Close-up', 'Far']);
});

it('red: a distance change reaches the row live (the level the engine is at is lit)', () => {
  live({ level: 'close_up', connected: true });
  expect(lit()).toEqual(['Close-up']);
  live({ level: 'far', connected: true });
  expect(lit()).toEqual(['Far']);
});

it('between stops the row lights nothing, never the last one, and says it is moving', () => {
  live({ level: null, connected: true });
  expect(lit()).toEqual([]);
  expect(all()).toContain(STUDIO_COPY.distanceMoving);
});

it('no body connected: the row says so, lights nothing and cannot be picked', () => {
  live({ level: null, connected: false });
  expect(lit()).toEqual([]);
  expect(all()).toContain(STUDIO_COPY.distanceNoBody);
  expect(radios().every((r) => r.props.disabled)).toBe(true);
  h.settings = { snapshot: { settings: { companion: {} }, live: { energy: null } } }; // an old daemon: no distance at all
  expect(all()).toContain(STUDIO_COPY.distanceNoBody);
});

it('red: choosing a level sends that level\'s stage name through the move door, the same names the brain uses', () => {
  live({ level: 'default', connected: true });
  radios()[1]!.props.onClick();
  radios()[2]!.props.onClick();
  radios()[0]!.props.onClick();
  expect(h.sent).toEqual([
    { cmd: 'move', action: DISTANCE_NAMES.close_up },
    { cmd: 'move', action: DISTANCE_NAMES.far },
    { cmd: 'move', action: DISTANCE_NAMES.default },
  ]);
  expect(DISTANCE_NAMES.far).toBe('farthest');
});
