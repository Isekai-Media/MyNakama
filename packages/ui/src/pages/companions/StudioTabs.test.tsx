/** Each sub-tab shows only its own settings: the movement settings and the
 *  stream event buttons live in the Movements tab and nowhere else; the persona's saved voice reaches the
 *  event buttons. */
import { expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
vi.mock('../../lib/daemon.ts', () => ({ daemonHttpUrl: (p: string) => p }));
import { StudioTabs, type StudioTabsProps } from './StudioTabs.tsx';
import { Tabs, tabId, tabPanelId } from '@nakama/kit';
import { MovementsTab } from './tabs/MovementsTab.tsx';
import { SpellbookTab } from './tabs/SpellbookTab.tsx';
import { NOTHING } from '../../lib/previewBridge.ts';
import type { PreviewBridge } from './usePreviewBridge.ts';
import type { SpeciesDetail } from '../../api/species.ts';
import type { StudioTabId } from '../../lib/companionStudio.ts';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}

const detail: SpeciesDetail = {
  id: 'pup', propId: 'fixture-pup', name: 'Pup', family: 'quadruped', birth: null, thumbRel: null, description: null,
  model: { file: 'prop.glb', bytes: 1024, rig: 'v3', bodyLengthM: 0.45, heightPx: 240 },
  movements: [{ name: 'stand_idle', kind: 'stay', loop: true }],
  defaultClip: 'stand_idle',
  voices: [],
  effects: [],
};
const persona = { id: 'tovar', avatar: { voice: { enabled: true, provider: 'local', voiceId: 'voice_owner', rate: 1.2 } } } as unknown as StudioTabsProps['persona'];
const props = (tab: StudioTabId, over: Partial<StudioTabsProps> = {}): StudioTabsProps => ({
  tabs: [{ id: 'movements', label: 'Movements' }, { id: 'model', label: 'Model' }, { id: 'effects', label: 'Effects' }, { id: 'obs', label: 'OBS' }],
  tab,
  onTab: () => undefined,
  detail,
  noCompanions: false,
  persona: undefined,
  bridge: { can: NOTHING, play: () => undefined, say: () => undefined, reaction: null, state: null } as unknown as PreviewBridge,
  link: null,
  stage: { width: 1920, height: 1080 },
  connections: { rows: [], count: 0, label: '0 live' },
  onClosed: () => undefined,
  streamer: true,
  testing: { speak: false, onSpeak: () => undefined },
  ...over,
});
const of = (tab: StudioTabId, over?: Partial<StudioTabsProps>) => elements(StudioTabs(props(tab, over)));
const has = (nodes: ReactElement<any>[], type: unknown) => nodes.some((n) => n.type === type);

it('the Movements tab is the one Movement tab, handed the companion, the preview, the profile and the speak switch', () => {
  const tab = of('movements').find((n) => n.type === MovementsTab)!;
  expect(tab.props).toMatchObject({ detail, streamer: true, noCompanions: false });
});

it.each(['model', 'effects', 'obs'] as const)('the %s tab holds no Movement tab (no movement settings, no stream events)', (tab) => {
  expect(has(of(tab), MovementsTab)).toBe(false);
});

it('the persona’s saved voice, and the speak switch, reach the Movement tab’s stream events', () => {
  const onSpeak = vi.fn();
  const tab = of('movements', { persona, testing: { speak: true, onSpeak } }).find((n) => n.type === MovementsTab)!;
  expect(tab.props.voice).toEqual({ provider: 'local', voiceId: 'voice_owner', rate: 1.2, pitch: 1, volume: 1, fx: undefined });
  expect(tab.props.testing.speak).toBe(true);
  tab.props.testing.onSpeak(false);
  expect(onSpeak).toHaveBeenCalledWith(false);
});

it('on the desktop profile the Movement tab is told so (it then shows no stream events)', () => {
  expect(of('movements', { streamer: false }).find((n) => n.type === MovementsTab)!.props.streamer).toBe(false);
});

it('the Movement tab is there before the companion is read (its settings come first)', () => {
  expect(of('movements', { detail: null }).find((n) => n.type === MovementsTab)!.props.detail).toBeNull();
});

it('the tab row names the one panel it switches, and the panel names the selected tab', () => {
  const nodes = of('model');
  const row = nodes.find((n) => n.type === Tabs)!;
  const panel = nodes.find((n) => n.props?.role === 'tabpanel')!;
  expect(panel.props.id).toBe(tabPanelId(row.props.idPrefix));
  expect(panel.props['aria-labelledby']).toBe(tabId(row.props.idPrefix, 'model'));
});

it('the Spellbook tab sits beside Movements and is handed the Studio’s companion, so it reads that companion’s book', () => {
  const tab = of('spellbook').find((n) => n.type === SpellbookTab)!;
  expect(tab.props.companion).toBe('pup');
  expect(tab.key).toBe('pup');
  expect(has(of('spellbook'), MovementsTab)).toBe(false);
});

it('the Spellbook tab says which plain state: no companion installed (null), or still reading the companion (undefined)', () => {
  expect(of('spellbook', { detail: null, noCompanions: true }).find((n) => n.type === SpellbookTab)!.props.companion).toBeNull();
  expect(of('spellbook', { detail: null }).find((n) => n.type === SpellbookTab)!.props.companion).toBeUndefined();
});

it.each(['movements', 'model', 'effects', 'obs'] as const)('the %s tab holds no Spellbook', (tab) => {
  expect(has(of(tab), SpellbookTab)).toBe(false);
});
