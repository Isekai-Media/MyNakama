/** One voice state, the persona's (round 2 A). The voice panel's previews speak the persona's saved voice and a link
 *  opens the persona editor's Voice section (the panel lives in the Humanoid Studio; the Companion Studio's Voice tab
 *  was removed in the scrub). The fourth-wall switch lives in the Movements tab and saves on the persona. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

const h = vi.hoisted(() => ({ update: vi.fn(async () => undefined), command: vi.fn(async () => undefined), alert: vi.fn(async () => undefined), seeds: [] as unknown[] }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (init: unknown) => [h.seeds.length ? h.seeds.shift() : typeof init === 'function' ? (init as () => unknown)() : init, vi.fn()],
  useEffect: () => undefined,
}));
vi.mock('react-router-dom', () => ({ Link: 'a' }));
vi.mock('../../../store/personas.ts', () => ({ usePersonas: (select: any) => select({ update: h.update }) }));
vi.mock('../../../api/avatar.ts', () => ({
  getIdleThoughts: async () => false, setIdleThoughts: async () => undefined,
  postAvatarCommand: h.command, postAvatarAlert: h.alert, postAvatarManeuver: async () => undefined,
}));
vi.mock('../../../components/ConversationTalk.tsx', () => ({ ConversationTalk: () => null }));

import { FourthWallControl, FourthWallSection, MovementsLayout, MovementsTab, QuickToggles } from './MovementsTab.tsx';
import { Toggle } from '@nakama/kit';
import { VoicePanel, savedVoice } from '../../../avatar/speech/VoicePanel.tsx';
import { StudioTabs } from '../StudioTabs.tsx';
import { TestPanel } from '../TestPanel.tsx';
import { TestControls } from '../TestControls.tsx';
import { TEST_ALERTS } from '../alerts.ts';
import { personaTabPath } from '../../../lib/personaSections.ts';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
/** The Movement tab StudioTabs places, laid out (its stateful shell's state, as on first open: the energy in force). */
const layoutOf = (nodes: ReactElement<any>[]) => {
  const tab = nodes.find((n) => n.type === MovementsTab)!;
  return MovementsLayout({ ...tab.props, level: 'calm', range: 'everywhere', moves: undefined, onAll: () => undefined });
};
const text = (n: any): string => typeof n === 'string' ? n : Array.isArray(n) ? n.map(text).join('') : n?.props ? text(n.props.children) : '';
const voice = { enabled: true, provider: 'local' as const, voiceId: 'voice_owner', rate: 1.25, pitch: 1, volume: 0.7, fx: 'radio' };
const persona = { id: 'tovar', avatar: { enabled: true, voice, fourthWall: { enabled: false }, tts: { enabled: true, alerts: true } } } as any;
const say = vi.fn(async () => undefined);
/** The panel's positional state: the sample line, the catalog, the library error, the catalog still loading. */
const PANEL_SEEDS = ['Preview line', [{ id: 'voice_owner', label: 'Owner', custom: true }], null, false];
const panel = () => {
  h.seeds = [...PANEL_SEEDS];
  return elements(VoicePanel({ persona, fire: vi.fn(), previewSay: say }));
};

beforeEach(() => { vi.clearAllMocks(); h.seeds = []; });

it('the previews speak in the persona’s saved voice, with its saved dials', () => {
  const nodes = panel();
  nodes.find((n) => n.type === 'button' && text(n).includes('Speak sample'))!.props.onClick();
  expect(say).toHaveBeenCalledWith('Preview line', { provider: 'local', voice: 'voice_owner', rate: 1.25, pitch: 1, volume: 0.7, fx: 'radio' });
  nodes.find((n) => n.type === 'button' && text(n) === 'Follow')!.props.onClick();
  expect(h.alert).toHaveBeenCalledWith('follow', { user: 'TestViewer', voice: savedVoice(voice) });
  expect(savedVoice(voice)).toEqual({ provider: 'local', voiceId: 'voice_owner', rate: 1.25, pitch: 1, volume: 0.7, fx: 'radio' });
  expect(savedVoice(undefined)).toEqual({ provider: 'local', voiceId: 'azelma', rate: 1, pitch: 1, volume: 1, fx: undefined });
});

it('it names the saved voice and links to the persona editor’s Voice section', () => {
  const nodes = panel();
  expect(text(nodes)).toContain('Owner');
  const link = nodes.find((n) => n.type === 'a' && text(n) === 'Change the voice in the persona’s settings')!;
  expect(link.props.to).toBe(personaTabPath('tovar', 'voice'));
  expect(link.props.to).toBe('/personas/tovar?tab=voice');
});

it('the Movements tab holds the fourth-wall switch, showing the persona’s saved value (on when none is saved)', () => {
  const nodes = elements(StudioTabs({ tabs: [], tab: 'movements', onTab: vi.fn(), detail: null, noCompanions: false, persona,
    bridge: { can: {}, play: vi.fn(), say } as any, link: null, stage: { width: 1920, height: 1080 }, connections: { rows: [], count: 0, label: '0 live' },
    onClosed: vi.fn(), streamer: true, testing: { speak: false, onSpeak: vi.fn() } }));
  const quick = elements(layoutOf(nodes)).find((n) => n.type === QuickToggles)!;
  expect(elements(QuickToggles(quick.props)).find((n) => n.type === FourthWallSection)!.props.persona).toBe(persona);
  const box = (p: any) => elements(FourthWallControl({ persona: p, onChange: vi.fn() })).find((n) => n.type === Toggle)!;
  expect(box(persona).props.checked).toBe(false);
  expect(box({ id: 'new', avatar: {} }).props.checked).toBe(true);
  expect(box(undefined).props.disabled).toBe(true);
});

it('switching it saves avatar.fourthWall.enabled on the persona, keeps the rest of the avatar, and tells the renderers', () => {
  const control = elements(FourthWallSection({ persona })).find((n) => n.type === FourthWallControl)!;
  control.props.onChange(true);
  expect(h.update).toHaveBeenCalledWith('tovar', { avatar: { ...persona.avatar, fourthWall: { enabled: true } } });
  expect(h.command).toHaveBeenCalledWith({ cmd: 'fourthWall', on: true });
});

// Review finding 1: the event buttons' voice is derived from the current persona, above the conditional tabs.
it('a voice saved in the persona editor reaches the Movements event buttons without a visit to the Voice tab', () => {
  const withVoice = (voiceId: string) => ({ ...persona, avatar: { ...persona.avatar, voice: { ...voice, voiceId } } });
  const eventButtons = (p: unknown) => elements(layoutOf(elements(StudioTabs({ tabs: [], tab: 'movements', onTab: vi.fn(), detail: null, noCompanions: false, persona: p as any,
    bridge: { can: {}, play: vi.fn(), say, reaction: null } as any, link: null, stage: { width: 1920, height: 1080 }, connections: { rows: [], count: 0, label: '0 live' },
    onClosed: vi.fn(), streamer: true, testing: { speak: true, onSpeak: vi.fn() } })))).find((n) => n.type === TestPanel)!;
  // Voice A is saved; Movements is the selected tab and stays selected. The Voice tab is never rendered.
  expect(eventButtons(withVoice('azelma')).props.voice).toEqual(savedVoice({ ...voice, voiceId: 'azelma' }));
  // The persona editor saves voice B (the personas store hands the Studio the new persona).
  const after = eventButtons(withVoice('voice_b'));
  const follow = TEST_ALERTS.find((a) => a.kind === 'follow')!;
  elements(TestPanel(after.props)).find((n) => n.type === TestControls)!.props.onPress(follow);
  expect(h.alert).toHaveBeenCalledWith('follow', expect.objectContaining({ speak: true, voice: savedVoice({ ...voice, voiceId: 'voice_b' }) }));
});
