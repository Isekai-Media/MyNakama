/** Energy and Range: the profile's default shown while unset, a pick saved to companion prefs, and back to the default. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const h = vi.hoisted(() => ({ settings: {} as Record<string, any>, profile: 'streamer' as any, words: null as any, rel: null as string | null, species: null as any, loads: [] as Array<string | null> }));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), useEffect: (fn: () => unknown) => { fn(); } }));
vi.mock('../store/settings.ts', () => {
  const useSettings = (pick: (s: any) => unknown) => pick(h.settings);
  useSettings.getState = () => h.settings;
  return { useSettings };
});
vi.mock('../store/profile.ts', () => ({ useProfile: (pick: (s: any) => unknown) => pick({ profile: h.profile }) }));
vi.mock('../store/species.ts', () => {
  const useSpecies = (pick: (s: any) => unknown) => pick({ snapshot: h.species });
  useSpecies.getState = () => ({ snapshot: h.species, load: vi.fn() });
  return { useSpecies };
});
vi.mock('../store/energyWords.ts', () => {
  const useEnergyWords = (pick: (s: any) => unknown) => pick({ rel: h.rel, words: h.words });
  useEnergyWords.getState = () => ({ load: (rel: string | null) => { h.loads.push(rel); } });
  return { useEnergyWords };
});
import { EnergyRangeControls } from './EnergyRangeControls.tsx';
import { STUDIO_COPY } from '../lib/companionStudio.ts';
import { ABILITY_WORDS_IN_TEXT } from '../avatar/companion/package/energyWords.ts';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  if (typeof node.type === 'function') return elements(node.type(node.props));
  return [node, ...elements(node.props?.children)];
}
const text = (node: any): string => (typeof node === 'string' ? node : Array.isArray(node) ? node.map(text).join('') : node?.props ? text(node.props.children) : '');
const radios = (label: string) => {
  const group = elements(EnergyRangeControls({})).find((n) => n.props?.role === 'radiogroup' && n.props['aria-label'] === label)!;
  return elements(group.props.children).filter((n) => n.props?.role === 'radio');
};
const checked = (label: string) => text(radios(label).find((r) => r.props['aria-checked'])!);

beforeEach(() => {
  h.profile = 'streamer';
  h.settings = { snapshot: { settings: { companion: { energy: null, range: null } } }, save: vi.fn(), load: vi.fn() };
  h.words = null;
  h.rel = 'companions/ground-quadruped/fox/companion.json';
  h.loads = [];
  h.species = { chosen: 'fox', species: [{ id: 'fox', manifest: 2, manifestRel: 'companions/ground-quadruped/fox/companion.json' }] };
});

it('unset: a stream shows Lively, a desk Calm, and the range Everywhere; no "Use the default" offered', () => {
  expect(checked('Energy')).toBe('Lively');
  expect(checked('Range')).toBe('Everywhere');
  h.profile = 'desktop';
  expect(checked('Energy')).toBe('Calm');
  expect(elements(EnergyRangeControls({})).some((n) => n.type === 'button' && text(n) === 'Use the default')).toBe(false);
});

it('offers Idle below Calm, and saves it', () => {
  expect(radios('Energy').map(text)).toEqual(['Idle', 'Calm', 'Lively', 'Hyper']);
  radios('Energy').find((r) => text(r) === 'Idle')!.props.onClick();
  expect(h.settings.save).toHaveBeenCalledWith({ companion: { energy: 'idle' } });
});

it('a pick is saved to companion prefs', () => {
  radios('Energy').find((r) => text(r) === 'Hyper')!.props.onClick();
  radios('Range').find((r) => text(r) === 'Air only')!.props.onClick();
  expect(h.settings.save.mock.calls).toEqual([[{ companion: { energy: 'hyper' } }], [{ companion: { range: 'air' } }]]);
});

it('a chosen one shows, and "Use the default" gives both back to the profile', () => {
  h.settings.snapshot.settings.companion = { energy: 'hyper', range: 'ground' };
  expect(checked('Energy')).toBe('Hyper');
  expect(checked('Range')).toBe('Ground only');
  elements(EnergyRangeControls({})).find((n) => n.type === 'button' && text(n) === 'Use the default')!.props.onClick();
  expect(h.settings.save).toHaveBeenCalledWith({ companion: { energy: null, range: null } });
});

// Finding 11: the sentence under the controls is the chosen companion's own line.
const FOX = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../library/companions/ground-quadruped/fox/companion.json', import.meta.url)), 'utf8')).energy;
const FLY = ABILITY_WORDS_IN_TEXT.find((w) => w.needs === 'fly')!.words;
const line = () => elements(EnergyRangeControls({ withSentences: true })).find((n) => n.type === 'p')!;
const OLD_TABLE = [/sleeps on its perch/, /something new every/i, /short flights/, /back to back/i];

it('the fox: every energy shows the fox\'s own line, and none names flight', () => {
  h.words = FOX;
  for (const e of ['idle', 'calm', 'lively', 'hyper'] as const) {
    h.settings.snapshot.settings.companion = { energy: e, range: null };
    const t = text(line());
    expect(t.toLowerCase()).toContain(FOX[e].toLowerCase());
    expect(t.replace(/On the ground and in the air\./, '')).not.toMatch(FLY);
  }
  for (const r of radios('Energy')) expect(String(r.props.title ?? '')).not.toMatch(FLY);
  expect(radios('Energy').find((r) => text(r) === 'Lively')!.props.title).toContain(FOX.lively);
});

it('a companion with no words shows the labels only: no energy sentence, never the old winged table', () => {
  h.words = null;
  for (const e of ['idle', 'calm', 'lively', 'hyper'] as const) {
    h.settings.snapshot.settings.companion = { energy: e, range: null };
    const t = text(line());
    for (const old of OLD_TABLE) expect(t).not.toMatch(old);
  }
  for (const r of radios('Energy')) for (const old of OLD_TABLE) expect(String(r.props.title ?? '')).not.toMatch(old);
  expect(radios('Energy').map(text)).toEqual(['Idle', 'Calm', 'Lively', 'Hyper']);
});

it('it asks for the chosen companion\'s words by its manifest path; none chosen asks for none', () => {
  elements(EnergyRangeControls({ withSentences: true }));
  expect(h.loads.at(-1)).toBe('companions/ground-quadruped/fox/companion.json');
  h.species = { chosen: null, species: [] };
  elements(EnergyRangeControls({ withSentences: true }));
  expect(h.loads.at(-1)).toBeNull();
});

it('a line that ends in its own stop gets one stop, never two', () => {
  h.words = { idle: 'rests.', calm: 'pads about!', lively: 'holds a place a while.', hyper: 'never still? ' };
  for (const e of ['idle', 'calm', 'lively', 'hyper'] as const) {
    h.settings.snapshot.settings.companion = { energy: e, range: null };
    const t = text(line());
    expect(t).not.toMatch(/[.!?]\s*[.!?]/);
  }
  h.settings.snapshot.settings.companion = { energy: 'lively', range: null };
  expect(text(line())).toMatch(/^Holds a place a while\. On the ground/);
});

it('words the store holds for another companion never show: the dragon path held while the fox is chosen', () => {
  h.words = FOX;
  h.rel = 'companions/winged-quadruped/dragon/companion.json';
  h.settings.snapshot.settings.companion = { energy: 'lively', range: null };
  expect(text(line()).toLowerCase()).not.toContain(FOX.lively.toLowerCase());
  for (const r of radios('Energy')) expect(r.props.title).toBeUndefined();
});

/** The Studio's Movement tab only (energy and range on top as filters): a fifth stop, Any (B3,
 *  2026-11-30: it was "All", a view that saved nothing). Any sends the energy `any`, so the body picks its own level,
 *  and the tab shows every move; a level stop is the energy itself. Settings and the OBS tab keep the four. */
const studio = (on: boolean, onChange = vi.fn()) => {
  const group = elements(EnergyRangeControls({ withSentences: true, all: { on, onChange } })).find((n) => n.props?.role === 'radiogroup' && n.props['aria-label'] === 'Energy')!;
  return elements(group.props.children).filter((n) => n.props?.role === 'radio');
};
const studioChecked = (on: boolean) => text(studio(on).find((r) => r.props['aria-checked'])!);

it('with the Any stop: five stops, Any first and labelled "Any" (never "All"); elsewhere the four', () => {
  expect(studio(false).map(text)).toEqual(['Any', 'Idle', 'Calm', 'Lively', 'Hyper']);
  expect(radios('Energy').map(text)).toEqual(['Idle', 'Calm', 'Lively', 'Hyper']);
  expect(studio(false).map(text)).not.toContain('All');
  expect(String(studio(false)[0]!.props.title)).toBe(STUDIO_COPY.anyStop);
});

it('Any sends {energy:"any"} through the same door as the levels, and shows every move', () => {
  const onChange = vi.fn();
  studio(false, onChange).find((r) => text(r) === 'Any')!.props.onClick();
  expect(onChange).toHaveBeenLastCalledWith(true);
  expect(h.settings.save).toHaveBeenCalledWith({ companion: { energy: 'any' } });
});

it('Any shows as chosen while the body picks (live any), even on a tab that has not picked it', () => {
  h.settings.snapshot = { settings: { companion: { energy: 'calm', range: null } }, live: { energy: 'any' } };
  expect(studioChecked(false)).toBe('Any');
  // Chosen, so "Use the default" is offered; no level is marked live.
  expect(elements(EnergyRangeControls({ all: { on: false, onChange: vi.fn() } })).some((n) => n.type === 'button' && text(n) === 'Use the default')).toBe(true);
  const line = elements(EnergyRangeControls({ withSentences: true, all: { on: false, onChange: vi.fn() } })).find((n) => n.type === 'p')!;
  expect(text(line)).toMatch(/picks its own energy/i);
});

it('a told level afterwards replaces it: saved even when it is the level in force, and the tab leaves Any', () => {
  h.settings.snapshot = { settings: { companion: { energy: null, range: null } }, live: { energy: 'any' } };
  const onChange = vi.fn();
  studio(true, onChange).find((r) => text(r) === 'Lively')!.props.onClick(); // Lively is the stream's default
  expect(onChange).toHaveBeenLastCalledWith(false);
  expect(h.settings.save).toHaveBeenCalledWith({ companion: { energy: 'lively' } });
  studio(true, onChange).find((r) => text(r) === 'Calm')!.props.onClick();
  expect(h.settings.save).toHaveBeenLastCalledWith({ companion: { energy: 'calm' } });
});

it('Settings (no Any stop) under a live any: no level is checked as if told, and the mark says Any', () => {
  h.settings.snapshot = { settings: { companion: { energy: 'hyper', range: null } }, live: { energy: 'any' } };
  expect(checked('Energy')).toBe('Hyper');
  expect(text(liveMark())).toBe(STUDIO_COPY.energyLive('Any', 'Hyper'));
});

/** Energy display syncs (2026-11-20): the row shows the energy the companion is in, wherever it is shown. */
const liveMark = (props = {}) => elements(EnergyRangeControls(props)).find((n) => n.props?.['data-energy-live'] !== undefined);

it('red from the walk: saved Hyper, the brain said idle: the row checks Idle and marks it live, on every page', () => {
  h.settings.snapshot = { settings: { companion: { energy: 'hyper', range: null } }, live: { energy: 'idle' } };
  expect(checked('Energy')).toBe('Idle');
  for (const props of [{}, { withSentences: true }, { withSentences: true, all: { on: false, onChange: vi.fn() } }]) {
    expect(text(liveMark(props))).toBe(STUDIO_COPY.energyLive('Idle', 'Hyper'));
  }
});

it('no live energy, or a live one equal to the setting: no mark', () => {
  h.settings.snapshot = { settings: { companion: { energy: 'hyper', range: null } }, live: { energy: null } };
  expect(liveMark()).toBeUndefined();
  h.settings.snapshot.live = { energy: 'hyper' };
  expect(liveMark()).toBeUndefined();
  h.settings.snapshot = { settings: { companion: { energy: 'hyper', range: null } } }; // an older daemon sends no live
  expect(liveMark()).toBeUndefined();
  expect(checked('Energy')).toBe('Hyper');
});

it('live over the default: "Use the default" is offered, and picking the live stop saves it', () => {
  h.settings.snapshot = { settings: { companion: { energy: null, range: null } }, live: { energy: 'idle' } };
  expect(text(liveMark())).toBe(STUDIO_COPY.energyLive('Idle', 'Lively'));
  expect(elements(EnergyRangeControls({})).some((n) => n.type === 'button' && text(n) === 'Use the default')).toBe(true);
  radios('Energy').find((r) => text(r) === 'Idle')!.props.onClick();
  expect(h.settings.save).toHaveBeenCalledWith({ companion: { energy: 'idle' } });
});

it('the live range: the range the companion set lights at once (no reload) and is marked live; the setting is untouched', () => {
  h.settings.snapshot.live = { energy: null, distance: { level: null, connected: true }, range: 'air', reach: { flies: true, ranges: ['everywhere', 'ground', 'air'], energies: ['idle', 'calm', 'lively', 'hyper'], distances: [] } };
  expect(checked('Range')).toBe('Air only');
  const live = elements(EnergyRangeControls({})).find((n) => n.props?.['data-range-live'] === '');
  expect(text(live)).toBe(STUDIO_COPY.rangeLive('Air only', 'Everywhere'));
  expect(h.settings.save).not.toHaveBeenCalled();
});

it('the live range: a fox is offered Ground only (never the air), a saved Air only is never shown as chosen, and its energies are its own', () => {
  h.settings.snapshot.settings.companion.range = 'air';
  h.settings.snapshot.live = { energy: null, distance: { level: null, connected: false }, range: 'ground', reach: { flies: false, ranges: ['ground'], energies: ['calm', 'lively'], distances: [] } };
  expect(radios('Range').map(text)).toEqual(['Ground only']);
  expect(checked('Range')).toBe('Ground only');
  expect(radios('Energy').map(text)).toEqual(['Calm', 'Lively']);
  const nodes = elements(EnergyRangeControls({}));
  expect(text(nodes.find((n) => n.props?.['data-range-ground-only'] === ''))).toBe(STUDIO_COPY.rangeGroundOnly);
  expect(nodes.some((n) => n.props?.['data-range-live'] === '')).toBe(false);
});
