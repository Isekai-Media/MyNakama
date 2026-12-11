/** The Companion Studio's parts: the picker chooses by id, movements play only when the preview can, the model and
 *  effects say plainly what the package has. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { Btn, companionArt, FactList, ListRow, PRESENCE_POSE, Tabs } from '@nakama/kit';
vi.mock('../../lib/daemon.ts', () => ({ daemonHttpUrl: (p: string) => p }));
// The picker's one state, the previewed companion: held as the test sets it, and its setter watched.
const h = vi.hoisted(() => ({ held: null as { from: string | null; id: string | null } | null, setHeld: vi.fn() }));
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(),
  useState: (init: unknown) => [h.held ?? (typeof init === 'function' ? (init as () => unknown)() : init), h.setHeld],
}));
beforeEach(() => { h.held = null; h.setHeld.mockReset(); });
import { CompanionPicker, CompanionPickerView, shownPreview } from './CompanionPicker.tsx';
import { ModelTab } from './tabs/ModelTab.tsx';
import { EffectsTab } from './tabs/EffectsTab.tsx';
import { CollapsedTabs } from './StudioTabs.tsx';
import { STUDIO_COPY } from '../../lib/companionStudio.ts';
import type { SpeciesDetail } from '../../api/species.ts';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
const text = (node: any): string => (typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(text).join('') : node?.props ? text(node.props.children) : '');

const pup = { id: 'pup', propId: 'fixture-pup', name: 'Pup', family: 'quadruped', birth: null, thumbRel: null, description: 'Four legs and a tail.' };
const owl = { ...pup, id: 'owl', propId: 'fixture-owl', name: 'Owl', thumbRel: 'props/fixture-owl/thumb.png', description: null };
const detail: SpeciesDetail = {
  ...pup,
  model: { file: 'prop.glb', bytes: 74_945_940, rig: 'v3', bodyLengthM: 0.45, heightPx: 240 },
  movements: [{ name: 'stand_idle', kind: 'stay', loop: true }, { name: 'tail_flick', kind: 'move', loop: false }, { name: 'stand_to_sit', kind: 'change', loop: false }],
  defaultClip: 'stand_idle',
  voices: [],
  effects: [],
};

/** The picker is a dropdown (port S8 Part A): it lists the installed companions and marks
 *  the one in use. The dropdown only previews: the box shows the previewed
 *  companion's awake still, and Load chooses it. */
describe('CompanionPicker', () => {
  const fox = { ...pup, id: 'fox', propId: '', name: 'Fox', family: 'ground-quadruped', description: 'Four legs, a tail and ears.', manifest: 2 };
  const species = [pup, owl, fox];
  const view = (chosen: string | null, preview: string | null = chosen, onPreview: (id: string) => void = () => undefined, onLoad: () => void = () => undefined) =>
    elements(CompanionPickerView({ species, chosen, preview, onPreview, onLoad }));
  const select = (nodes: ReactElement<any>[]) => nodes.find((n) => n.type === 'select')!;
  const load = (nodes: ReactElement<any>[]) => nodes.find((n) => n.type === Btn)!;

  it('a dropdown of the installed companions, by name, holding the one previewed; the one in use is marked', () => {
    const nodes = view('owl', 'fox');
    expect(nodes.filter((n) => n.props?.role === 'radio')).toHaveLength(0);
    expect(select(nodes).props.value).toBe('fox');
    expect(select(nodes).props['aria-label']).toBe(STUDIO_COPY.pickerTitle);
    const options = nodes.filter((n) => n.type === 'option');
    expect(options.map((o) => o.props.value)).toEqual(['pup', 'owl', 'fox']);
    // Every companion is drawn by the one body engine, so no option carries an engine mark (port S10, Part A).
    expect(options.map(text)).toEqual(['Pup', 'Owl (in use)', 'Fox']);
    expect(options.map(text).join('')).not.toMatch(/engine/);
  });

  it('the box shows the previewed companion: its awake still (as on the Overview), else its thumb, else its initial; and its line', () => {
    const awake = view('owl', 'fox');
    const still = awake.find((n) => n.type === 'img')!;
    expect(still.props.src).toBe(companionArt('fox')!.art[PRESENCE_POSE.awake]);
    expect(PRESENCE_POSE.awake).toBe('hero');
    // The same box, never resized.
    expect(still.props.className).toContain('w-10 h-10');
    expect(awake.some((n) => n.type === 'p' && text(n) === 'Four legs, a tail and ears.')).toBe(true);
    const withThumb = view('pup', 'owl');
    expect(withThumb.some((n) => n.type === 'img' && n.props.src.endsWith(encodeURIComponent('props/fixture-owl/thumb.png')))).toBe(true);
    const withLine = view('owl', 'pup');
    expect(withLine.some((n) => n.type === 'img')).toBe(false);
    expect(withLine.some((n) => n.props?.['aria-hidden'] === 'true' && text(n) === 'P' && n.props.className.includes('w-10 h-10'))).toBe(true);
    expect(withLine.some((n) => n.type === 'p' && text(n) === 'Four legs and a tail.')).toBe(true);
  });

  it('a dropdown change only previews: it chooses nothing and saves nothing', () => {
    const onChoose = vi.fn();
    const picker = CompanionPicker({ species, chosen: 'owl', onChoose });
    picker.props.onPreview('fox');
    expect(h.setHeld).toHaveBeenCalledWith({ from: 'owl', id: 'fox' });
    expect(onChoose).not.toHaveBeenCalled();
  });

  it('Load, under the companions, chooses the previewed companion by id; it is off while the previewed one is in use', () => {
    const onChoose = vi.fn();
    h.held = { from: 'owl', id: 'fox' };
    const picker = CompanionPicker({ species, chosen: 'owl', onChoose });
    expect(picker.props.preview).toBe('fox');
    picker.props.onLoad();
    expect(onChoose).toHaveBeenCalledWith('fox');
    expect(load(view('owl', 'fox')).props.disabled).toBe(false);
    expect(text(load(view('owl', 'fox')))).toBe(STUDIO_COPY.load);
    expect(load(view('owl', 'owl')).props.disabled).toBe(true);
  });

  it('a Load, a way back or Settings moving the companion in use brings the dropdown back to it', () => {
    expect(shownPreview({ from: 'owl', id: 'fox' }, 'owl', species)).toBe('fox');
    expect(shownPreview({ from: 'owl', id: 'fox' }, 'fox', species)).toBe('fox');
    expect(shownPreview({ from: 'owl', id: 'fox' }, 'pup', species)).toBe('pup');
    // A previewed companion that is no longer installed is not shown.
    expect(shownPreview({ from: 'owl', id: 'gone' }, 'owl', species)).toBe('owl');
  });

  it('the one in use is the only option marked, with no note that its body is missing', () => {
    const nodes = view('fox');
    expect(nodes.filter((n) => n.type === 'option').map(text)).toEqual(['Pup', 'Owl', 'Fox (in use)']);
    expect(nodes.some((n) => n.props?.role === 'status')).toBe(false);
    expect(text(nodes[0])).not.toMatch(/arrives|no companion/i);
  });

  it('none installed says so', () => {
    expect(text(CompanionPickerView({ species: [], chosen: null, preview: null, onPreview: () => undefined, onLoad: () => undefined }))).toBe(STUDIO_COPY.noCompanions);
  });
});

// The moves list (MoveList) is pinned in tabs/MovementsTab.test.tsx with the Movement tab's filter.

describe('ModelTab and EffectsTab', () => {
  it('the model in plain units, and no link to the humanoid page that left with VRM', () => {
    const nodes = elements(ModelTab({ detail }));
    const facts = nodes.find((n) => n.type === FactList)!.props.items as Array<{ value: string }>;
    const all = facts.map((f) => f.value).join(' ');
    expect(all).toContain('71.5 MB');
    expect(all).toContain('45 cm');
    expect(all).toContain('240 px');
    expect(nodes.some((n) => n.props?.to === '/companions/humanoid')).toBe(false);
  });

  it('effects: what the package offers, or an honest empty line', () => {
    expect(text(EffectsTab({ detail }))).toBe(STUDIO_COPY.noEffects);
    const rows = elements(EffectsTab({ detail: { ...detail, effects: [{ id: 'ember', label: 'Ember breath' }] } })).filter((n) => n.type === ListRow);
    expect(rows.map((r) => r.props.title)).toEqual(['Ember breath']);
  });
});

describe('CollapsedTabs', () => {
  const tabs = [{ id: 'movements', label: 'Movements' }, { id: 'model', label: 'Model' }, { id: 'effects', label: 'Effects' }] as const;

  it('the strip beside a full preview is the kit tabs standing in a column, the tab it returns to marked', () => {
    const strip = CollapsedTabs({ tabs, active: 'model', onOpen: () => undefined }) as ReactElement<any>;
    expect(strip.type).toBe(Tabs);
    expect(strip.props).toMatchObject({ label: 'Companion', vertical: true, active: 'model' });
  });

  it('picking a tab opens it', () => {
    const onOpen = vi.fn();
    (CollapsedTabs({ tabs, active: 'movements', onOpen }) as ReactElement<any>).props.onPick('effects');
    expect(onOpen).toHaveBeenCalledWith('effects');
  });
});
