/** The Companion Studio tidied. The Voice tab is gone and each of its controls has a home
 *  (the package's voices in the Model tab, idle thoughts at the top of Movements beside the fourth wall); a saved tab of
 *  `voice` opens a tab that exists; the lighting is one dropdown, Follow the clock first; the event reactions and their
 *  cooldowns left the Movements tab for the persona editor's Stream tab (PersonaEditor.reactions.test.tsx), so no
 *  reaction cooldown is edited in two places; "Break the fourth wall" sits at the very top of Movements. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

const h = vi.hoisted(() => ({
  settings: {} as Record<string, any>,
  update: vi.fn(async () => undefined),
  command: vi.fn(async () => undefined),
  setThoughts: vi.fn(async () => undefined),
  seeds: [] as unknown[],
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (init: unknown) => [h.seeds.length ? h.seeds.shift() : typeof init === 'function' ? (init as () => unknown)() : init, vi.fn()],
  useEffect: () => undefined,
}));
vi.mock('react-router-dom', () => ({ Link: 'a' }));
vi.mock('../../store/settings.ts', () => {
  const useSettings = (pick: (s: any) => unknown) => pick(h.settings);
  useSettings.getState = () => h.settings;
  return { useSettings };
});
vi.mock('../../store/personas.ts', () => ({ usePersonas: (select: any) => select({ update: h.update }) }));
vi.mock('../../api/avatar.ts', () => ({
  getIdleThoughts: async () => false, setIdleThoughts: h.setThoughts,
  postAvatarCommand: h.command, postAvatarAlert: async () => undefined, postAvatarManeuver: async () => undefined,
}));

import { Collapsible, FactList, Toggle } from '@nakama/kit';
import { DEFAULT_COMPANION_EVENTS, DEFAULT_COMPANION_IDLE } from '@nakama/contracts/settings';
import { LIGHTING, STUDIO_COPY, shownStudioTab, studioTabs } from '../../lib/companionStudio.ts';
import { StudioTabs } from './StudioTabs.tsx';
import { StudioStrip } from './StudioStrip.tsx';
import { ModelTab } from './tabs/ModelTab.tsx';
import { FourthWallSection, IdleThoughtsControl, IdleThoughtsSection, MovementsLayout, MovementsTab, QuickToggles } from './tabs/MovementsTab.tsx';
import { MovementSection, SecondsField } from './MovementSection.tsx';
import { TestPanel } from './TestPanel.tsx';
import { TestControls } from './TestControls.tsx';
import { EventReactions } from './EventReactions.tsx';

/** Every element of a tree, without rendering function components. */
function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
const text = (n: any): string => typeof n === 'string' || typeof n === 'number' ? String(n) : Array.isArray(n) ? n.map(text).join('') : n?.props ? text(n.props.children) : '';
const snapshot = (profile: 'streamer' | 'desktop') => ({ profile, modules: [] }) as any;
const persona = { id: 'tovar', avatar: { enabled: true, fourthWall: { enabled: false } } } as any;
const detail = (voices: Array<{ id: string; label: string }>) => ({
  id: 'fox', name: 'Fox', family: 'ground-quadruped', voices, movements: [], defaultClip: null,
  model: { file: 'fox.glb', bytes: 2048, rig: null, bodyLengthM: null, heightPx: null },
}) as any;
const tabsProps = (tab: string) => ({ tabs: studioTabs(snapshot('streamer')), tab: tab as any, onTab: vi.fn(), detail: detail([]), noCompanions: false, persona,
  bridge: { can: {}, play: vi.fn(), say: vi.fn(), reaction: null } as any, link: null, stage: { width: 1920, height: 1080 },
  connections: { rows: [], count: 0, label: '0 live' } as any, onClosed: vi.fn(), streamer: true, testing: { speak: false, onSpeak: vi.fn() } });
const layout = (streamer = true) => MovementsLayout({ ...tabsProps('movements'), detail: null, voice: undefined, level: 'calm', range: 'everywhere', moves: undefined, onAll: () => undefined, streamer } as any);

beforeEach(() => {
  vi.clearAllMocks();
  h.seeds = [];
  h.settings = { snapshot: { settings: { companion: { events: structuredClone(DEFAULT_COMPANION_EVENTS), idle: { ...DEFAULT_COMPANION_IDLE } } } }, save: vi.fn() };
});

it('the Studio has no Voice tab, on either profile', () => {
  for (const p of ['streamer', 'desktop'] as const) expect(studioTabs(snapshot(p)).map((t) => t.id)).not.toContain('voice');
  expect(studioTabs(snapshot('streamer')).map((t) => t.label)).not.toContain('Voice');
});

it('rule 4: a saved Studio tab of `voice` (or any retired id) opens Movements, a tab that exists; a real tab stays', () => {
  expect(shownStudioTab('voice')).toBe('movements');
  expect(shownStudioTab('nonsense')).toBe('movements');
  for (const t of studioTabs(snapshot('streamer'))) expect(shownStudioTab(t.id)).toBe(t.id);
  // The tab row and the panel both land on Movements: the row marks it, and the panel is the Movements tab.
  const nodes = elements(StudioTabs(tabsProps('voice')));
  expect(nodes.some((n) => n.type === MovementsTab)).toBe(true);
  expect(nodes.find((n) => n.props?.role === 'tabpanel')!.props['aria-labelledby']).toBe('studio-tab-movements');
});

it('the package’s voices moved to the Model tab, as a row of the model’s facts; none reads plainly', () => {
  const facts = (voices: Array<{ id: string; label: string }>) => elements(ModelTab({ detail: detail(voices) })).find((n) => n.type === FactList)!.props.items;
  const row = (voices: Array<{ id: string; label: string }>) => facts(voices).find((i: any) => i.label === 'Voices');
  expect(row([{ id: 'a', label: 'Growl' }, { id: 'b', label: 'Purr' }]).value).toBe('Growl, Purr');
  expect(row([]).value).toBe(STUDIO_COPY.noPackageVoices);
});

it('"Break the fourth wall" is the very top of the Movements tab, with the idle-thoughts switch beside it', () => {
  const top = ([] as ReactElement<any>[]).concat(layout().props.children).filter(Boolean)[0]!;
  expect(top.type).toBe(QuickToggles);
  const quick = elements(QuickToggles({ persona }));
  expect(quick.map((n) => n.type).filter((t) => t === FourthWallSection || t === IdleThoughtsSection)).toEqual([FourthWallSection, IdleThoughtsSection]);
  // Not folded away: the quick toggles are never inside a Collapsible.
  expect(quick.some((n) => n.type === Collapsible)).toBe(false);
  // And the fourth wall is nowhere else in the tab.
  expect(elements(layout()).filter((n) => n.type === FourthWallSection)).toHaveLength(0);
});

it('the idle-thoughts switch shows the daemon’s state and saves through the same idle-thoughts call as before', () => {
  const sw = (on: boolean) => elements(IdleThoughtsControl({ on, onChange: vi.fn() })).find((n) => n.type === Toggle)!;
  expect(sw(true).props.checked).toBe(true);
  expect(sw(false).props.checked).toBe(false);
  h.seeds = [false];
  const control = elements(IdleThoughtsSection()).find((n) => n.type === IdleThoughtsControl)!;
  control.props.onChange(true);
  expect(h.setThoughts).toHaveBeenCalledWith(true);
});

it('the Movements tab edits no reaction cooldown: Stream events holds only the test buttons', () => {
  const panel = TestPanel({ bridge: tabsProps('movements').bridge, speak: false, onSpeak: () => undefined }) as ReactElement<any>;
  expect(([] as ReactElement<any>[]).concat(panel.props.children).filter(Boolean).map((k) => k.type)).toEqual([TestControls]);
  expect(elements(layout()).some((n) => n.type === EventReactions)).toBe(false);
});

it('the movement settings no longer reset the event reactions: "Use the defaults" puts back the idle rhythm only', () => {
  // A tuned reaction alone does not offer the movement settings' reset.
  h.settings.snapshot.settings.companion.events.raid.cooldownSeconds = 77;
  const deep = (node: any): ReactElement<any>[] => {
    if (Array.isArray(node)) return node.flatMap(deep);
    if (!node || typeof node !== 'object') return [];
    if (typeof node.type === 'function' && node.type !== SecondsField && /^[A-Z]/.test(node.type.name) && node.type.name !== 'EnergyRangeControls' && node.type.name !== 'DistanceRow') return [node, ...deep(node.type(node.props))];
    return [node, ...deep(node.props?.children)];
  };
  const reset = () => deep(MovementSection()).find((n) => text(n) === 'Use the defaults' && typeof n.props.onClick === 'function');
  expect(reset()).toBeUndefined();
  h.settings.snapshot.settings.companion.idle.lapSeconds = 30;
  reset()!.props.onClick();
  expect(h.settings.save).toHaveBeenCalledWith({ companion: { idle: DEFAULT_COMPANION_IDLE } });
  expect(deep(MovementSection()).some((n) => n.type === SecondsField && n.props.label === 'Cooldown')).toBe(false);
});

it('the lighting is one dropdown, Follow the clock first and chosen by default; each choice is the same stored one', () => {
  const onLighting = vi.fn();
  const strip = (canLight: boolean, lighting = 'clock') => elements(StudioStrip({ stages: [], world: null, onWorld: () => undefined, lighting: lighting as any, canLight, onLighting,
    size: '1920x1080' as any, screen: null, onSize: () => undefined, shadow: true, onShadow: () => undefined, facecam: null }));
  const nodes = strip(true);
  expect(nodes.some((n) => n.props?.role === 'radiogroup' || n.props?.role === 'radio')).toBe(false);
  const select = nodes.find((n) => n.type === 'select' && n.props['aria-label'] === 'Lighting')!;
  expect(select.props.value).toBe('clock');
  const options = elements(select.props.children).filter((n) => n.type === 'option');
  expect(options.map((o) => o.props.value)).toEqual(LIGHTING.map((l) => l.id));
  expect(options.map((o) => text(o))).toEqual(LIGHTING.map((l) => l.label));
  expect(options[0]!.props.value).toBe('clock');
  select.props.onChange({ target: { value: 'dusk' } });
  expect(onLighting).toHaveBeenCalledWith(LIGHTING.find((l) => l.id === 'dusk'));
  // Without the engine's hour, only Follow the clock can be chosen; the rest are listed but disabled.
  const off = elements(strip(false).find((n) => n.type === 'select' && n.props['aria-label'] === 'Lighting')!.props.children).filter((n) => n.type === 'option');
  expect(off.map((o) => Boolean(o.props.disabled))).toEqual(LIGHTING.map((l) => l.hour !== null));
  expect(strip(true, 'night').find((n) => n.type === 'select' && n.props['aria-label'] === 'Lighting')!.props.value).toBe('night');
});
