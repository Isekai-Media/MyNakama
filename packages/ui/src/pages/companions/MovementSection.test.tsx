/** The studio's Movement settings: the energy (with the tab's All stop) and range, and Idle's lap and rest, saved to the
 *  companion's settings; empty is the engine's own data, and "Use the defaults" puts them back. The event reactions
 *  live in the persona editor's Stream tab now (EventReactions.test.tsx). Built from the kit only. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const h = vi.hoisted(() => ({ settings: {} as Record<string, any>, profile: 'streamer' as any }));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), useEffect: () => undefined, useState: (v: unknown) => [v, () => undefined] }));
vi.mock('../../store/settings.ts', () => {
  const useSettings = (pick: (s: any) => unknown) => pick(h.settings);
  useSettings.getState = () => h.settings;
  return { useSettings };
});
vi.mock('../../store/profile.ts', () => ({ useProfile: (pick: (s: any) => unknown) => pick({ profile: h.profile }) }));
// The energy controls read the chosen companion's words (finding 11); this page's tests need none.
vi.mock('../../store/species.ts', () => ({ useSpecies: Object.assign((pick: (s: any) => unknown) => pick({ snapshot: null }), { getState: () => ({ snapshot: null, load: () => undefined }) }) }));
vi.mock('../../store/energyWords.ts', () => ({ useEnergyWords: Object.assign((pick: (s: any) => unknown) => pick({ rel: null, words: null }), { getState: () => ({ load: () => undefined }) }) }));
import { MovementSection, SecondsField } from './MovementSection.tsx';
import { DistanceRow } from './DistanceRow.tsx';
import { EnergyRangeControls } from '../../components/EnergyRangeControls.tsx';
import { Btn, Collapsible, TextField } from '@nakama/kit';
import { DEFAULT_COMPANION_EVENTS, DEFAULT_COMPANION_IDLE } from '@nakama/contracts/settings';

/** Every element, function components included (each one AND what it renders). */
function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  if (typeof node.type === 'function') return [node, ...elements(node.type(node.props))];
  return [node, ...elements(node.props?.children)];
}
const text = (node: any): string => (typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(text).join('') : node?.props ? text(node.props.children) : '');
const all = (p: Parameters<typeof MovementSection>[0] = {}) => elements(MovementSection(p));
const field = (label: string) => all().find((n) => n.type === TextField && n.props.label === label)!;

beforeEach(() => {
  h.profile = 'streamer';
  h.settings = {
    snapshot: { settings: { companion: { energy: null, range: null, events: structuredClone(DEFAULT_COMPANION_EVENTS), idle: { ...DEFAULT_COMPANION_IDLE } } } },
    save: vi.fn(),
    load: vi.fn(),
  };
});

it('is one kit section carrying the energy selector, Idle included, and the Any stop the tab hands it', () => {
  expect((MovementSection({}) as ReactElement).type).toBe(Collapsible);
  const stops = (p: Parameters<typeof MovementSection>[0]) => {
    const group = all(p).find((n) => n.props?.role === 'radiogroup' && n.props['aria-label'] === 'Energy')!;
    return elements(group.props.children).filter((n) => n.props?.role === 'radio').map(text);
  };
  expect(stops({})).toEqual(['Idle', 'Calm', 'Lively', 'Hyper']);
  expect(stops({ all: { on: false, onChange: () => undefined } })).toEqual(['Any', 'Idle', 'Calm', 'Lively', 'Hyper']);
});

it('holds no event reactions: they are in the persona editor’s Stream tab', () => {
  expect(all().some((n) => n.props?.role === 'switch')).toBe(false);
});

it('an empty seconds field is the default; a set one shows its number', () => {
  expect(field('Lap (s)').props.defaultValue).toBe('');
  expect(field('Lap (s)').props.placeholder).toMatch(/default/i);
  h.settings.snapshot.settings.companion.idle.restSeconds = 600;
  expect(field('Rest (s)').props.defaultValue).toBe('600');
});

it('"Use the defaults" appears once a timing is tuned, and puts the timings back (the reactions have their own)', () => {
  const reset = () => all().find((n) => n.type === Btn && text(n) === 'Use the defaults');
  expect(reset()).toBeUndefined();
  h.settings.snapshot.settings.companion.idle.lapSeconds = 30;
  reset()!.props.onClick();
  expect(h.settings.save).toHaveBeenCalledWith({ companion: { idle: DEFAULT_COMPANION_IDLE } });
});

it('a seconds field saves a good number on commit, empty as null, and refuses a bad one without saving', () => {
  const onSave = vi.fn();
  const props = (value: number | null) => ({ label: 'Rest', value, bounds: { min: 1, max: 3600 }, onSave });
  const box = (value: number | null) => elements(SecondsField(props(value))).find((n) => n.type === TextField)!;
  box(null).props.onCommit('600');
  box(600).props.onCommit('');
  box(null).props.onCommit('later');
  expect(onSave.mock.calls).toEqual([[600], [null]]);
});

it('the distance row sits right beside the range (the distance axis)', () => {
  h.settings = { snapshot: { settings: { companion: {} }, live: { energy: null, distance: { level: 'far', connected: true } } } };
  const nodes = all();
  const range = nodes.findIndex((n) => n.type === EnergyRangeControls);
  const row = nodes.findIndex((n) => n.type === DistanceRow);
  expect(range).toBeGreaterThan(-1);
  expect(row).toBeGreaterThan(range);
  expect(nodes.slice(range + 1, row).some((n) => n.type === SecondsField)).toBe(false);
});
