import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SttCallbacks } from '../avatar/speech/stt.ts';

// Match the existing component fixtures: execute event props and re-read the real store.
// Only TalkHost's effect runs; Studio rendering cannot touch a renderer or a device.
const h = vi.hoisted(() => ({
  runEffect: false, cleanup: undefined as (() => void) | undefined, seeds: [] as unknown[], path: '/companions',
  voice: undefined as ((state: any) => void) | undefined, runtime: undefined as ((state: any) => void) | undefined,
  callbacks: [] as any[], active: false, factory: vi.fn(), dispose: vi.fn(),
  converse: vi.fn(async () => ({ ok: true, reply: 'Fresh reply' })),
  preview: vi.fn(), update: vi.fn(async () => {}), selection: vi.fn(), effects: [] as (() => void)[],
}));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (value: any) => [h.seeds.length ? h.seeds.shift() : typeof value === 'function' ? value() : value, vi.fn()],
  useEffect: (effect: () => any) => { if (h.runEffect) h.cleanup = effect(); else h.effects.push(effect); },
  useRef: (value: any) => ({ current: value }), useMemo: (fn: () => any) => fn(), useCallback: (fn: any) => fn,
  useSyncExternalStore: (_subscribe: any, snapshot: () => any) => snapshot(),
}));
vi.mock('react-router-dom', () => ({ Link: 'a', useLocation: () => ({ pathname: h.path }) }));
vi.mock('../lib/daemon.ts', () => ({ daemonHttpUrl: (path: string) => path }));
vi.mock('../api/avatar.ts', () => ({
  getClis: async () => ({ clis: [{ personaId: 'proof', role: 'main', state: 'running' }] }),
  getAvatarSpeaking: async () => ({ speaking: false, queued: 0 }), postConverse: h.converse,
  postAvatarCommand: vi.fn(async () => {}), postWarmCli: vi.fn(async () => {}), postAvatarAlert: vi.fn(async () => {}),
}));
vi.mock('../api/personas.ts', () => ({ listPersonas: async () => [{ id: 'proof', avatar: { enabled: true } }], getPersonaBrain: async () => ({ held: false }) }));
vi.mock('../api/settings.ts', () => ({ getSettings: async () => ({ settings: { conversation: { silenceMs: 10 } } }) }));
vi.mock('../api/voiceControl.ts', () => ({ subscribeVoiceControl: (receive: any) => { h.voice = receive; return () => {}; } }));
vi.mock('../avatar/speech/stt.ts', () => ({ createSttProvider: () => {
  h.factory(); return { id: 'fake', isAvailable: () => true,
    start: (cb: any) => { h.active = true; h.callbacks.push(cb); }, stop: vi.fn(),
    dispose: () => { h.active = false; h.dispose(); } };
} }));
vi.mock('../avatar/useAvatarStage.ts', () => ({ useAvatarStage: () => ({ status: 'ready', fire: vi.fn(), previewSay: h.preview }) }));
vi.mock('../avatar/speech/voiceSession.ts', () => ({ pocketCatalog: async () => ({ voices: [{ id: 'marius', label: 'Marius' }] }) }));
vi.mock('../store/personas.ts', () => ({ usePersonas: (select: any) => select({ byId: { proof: { id: 'proof', avatar: { voice: { enabled: true, provider: 'local', voiceId: 'marius' } } } }, order: ['proof'], update: h.update, refresh: vi.fn() }) }));
vi.mock('../store/avatar.ts', () => ({ useAvatar: (select: any) => select({ diag: [], setAll: vi.fn() }) }));
vi.mock('../store/profile.ts', () => ({ useProfile: (select: any) => select({ profile: 'streamer' }) }));
vi.mock('../store/runtime.ts', () => ({ useRuntime: { subscribe: (receive: any) => { h.runtime = receive; return () => {}; } } }));
vi.mock('../store/connection.ts', () => ({ useConnection: { subscribe: () => () => {} } }));
// The daemon mic bit (C7b) has its own suite; this one hand-mocks lib/daemon.ts, which has no socket URL.
vi.mock('./micWanted.ts', () => ({ followMicWanted: () => () => {} }));
vi.mock('./VoicePlayer.tsx', () => ({ useListen: { subscribe: () => () => {}, getState: () => ({ connected: true }) } }));
vi.mock('../components/voiceCli.ts', () => ({ useRendererState: () => ({ renderers: [{}] }), nobodyCanHear: () => false }));
vi.mock('./useMicControl.ts', () => ({ useMicControl: () => ({ status: {} }) }));
vi.mock('../lib/chatWidget.ts', () => ({ isChatWidget: () => false }));
vi.mock('./micRule.tsx', async original => ({ ...await original<typeof import('./micRule.tsx')>(), useMicInstallBlock: () => null }));
vi.mock('./talkState.ts', async original => {
  const state = await original<typeof import('./talkState.ts')>();
  return { ...state,
    useTalk: Object.assign(() => state.useTalk.getState(), state.useTalk),
    useTalkOwner: Object.assign((select: any) => select(state.useTalkOwner.getState()), state.useTalkOwner),
  };
});

import { VoicePanel } from '../avatar/speech/VoicePanel.tsx';
import { VoicePicker } from '../components/VoicePicker.tsx';
import { StudioHost, CompanionStudioLazy } from '../pages/companions/StudioHost.tsx';
import { ConversationTalk } from '../components/ConversationTalk.tsx';
import { Btn } from '@nakama/kit';
import { TalkControl } from '../pages/chatWindow/TalkControl.tsx';
import { TalkHost } from './TalkHost.tsx';
import { useTalk, reportSpeechActivity } from './talkState.ts';
import { ListenPlayer } from './player.ts';

const nodes = (n: any): any[] => Array.isArray(n) ? n.flatMap(nodes) : n?.props ? [n, ...nodes(n.props.children)] : [];
const text = (n: any): string => typeof n === 'string' ? n : Array.isArray(n) ? n.map(text).join('') : n?.props ? text(n.props.children) : '';
// A raw button, or the kit's Btn (TalkControl's Talk), found by its words.
const button = (tree: any, label: string) => nodes(tree).find(n => (n.type === 'button' || n.type === Btn) && text(n) === label);
const voice = (mode = 'on') => ({ mode, changing: false, error: null, replies: [], library: true });
// The voice panel, as a studio page mounts it: the persona, the stage's fire and its local preview. (Its page, the
// Humanoid Studio, left with the humanoid model on 2026-12-07; the panel and its Talk rules are what this suite pins.)
const PERSONA = { id: 'proof', avatar: { voice: { enabled: true, provider: 'local', voiceId: 'marius' } } };
function panelFrom(_entry: 'the voice panel') {
  return { props: { persona: PERSONA, fire: vi.fn(), previewSay: h.preview, onSelectionChange: vi.fn() } as any };
}
function talkFrom(panel: any) {
  const tree = VoicePanel(panel.props);
  const shared = nodes(tree).find(n => n.type === ConversationTalk);
  expect(shared, 'reachable Studio must render the shared Talk control').toBeDefined();
  expect(nodes(tree).some(n => n.type === TalkHost)).toBe(false);
  return ConversationTalk(shared.props);
}
const row = () => TalkControl({ state: useTalk.getState().voice, readOnly: false });
async function clickTalk(panel: any) {
  button(talkFrom(panel), 'Talk').props.onClick();
  await vi.advanceTimersByTimeAsync(0);
}
let fixtureTime = Date.now();
beforeEach(async () => {
  vi.useFakeTimers({ now: fixtureTime += 60_000 }); vi.clearAllMocks(); h.callbacks = []; h.effects = []; h.seeds = []; h.active = false;
  h.preview.mockImplementation(async () => {});
  vi.stubGlobal('window', { location: { search: '' }, setTimeout });
  vi.stubGlobal('BroadcastChannel', class { onmessage = null; postMessage() {} close() {} });
  h.runEffect = true; TalkHost(); h.runEffect = false;
  h.voice?.(voice()); await vi.advanceTimersByTimeAsync(0);
});

it.each(['the voice panel'] as const)('%s holds Talk across local synthesis/playback and rejects stale recognition after settlement', async entry => {
  const panel = panelFrom(entry); await clickTalk(panel);
  const stale = h.callbacks[0] as SttCallbacks;
  let finish!: () => void;
  h.preview.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
  h.seeds = ['Preview line', [], null, false];
  const tree = VoicePanel(panel.props);
  button(tree, '▶ Speak sample').props.onClick();
  expect(h.active).toBe(false);
  await vi.advanceTimersByTimeAsync(1000);
  expect(h.callbacks).toHaveLength(1);
  h.voice?.(voice('muted')); reportSpeechActivity('say');
  await vi.advanceTimersByTimeAsync(1000);
  expect(h.active).toBe(false);
  finish(); await vi.advanceTimersByTimeAsync(299);
  expect(h.active).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(h.active).toBe(true);
  stale.onFinal?.('delete system32'); await vi.advanceTimersByTimeAsync(20);
  expect(h.converse).not.toHaveBeenCalled();
  h.callbacks.at(-1).onFinal('Fresh microphone words'); await vi.advanceTimersByTimeAsync(20);
  expect(h.converse).toHaveBeenCalledTimes(1); expect(h.converse).toHaveBeenCalledWith('Fresh microphone words');
});

it.each(['the voice panel'] as const)('%s cannot start Talk during a Mention audition, and a later start needs fresh grace', async entry => {
  const panel = panelFrom(entry);
  let finish!: () => void;
  h.preview.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
  h.seeds = ['Preview line', [], null, false];
  const tree = VoicePanel(panel.props);
  const mention = nodes(tree).find(n => n.type === 'button' && text(n).includes('Mention'));
  expect(mention).toBeDefined(); mention.props.onClick();
  await clickTalk(panel); await vi.advanceTimersByTimeAsync(1000);
  expect(h.callbacks).toHaveLength(0);
  finish(); await vi.advanceTimersByTimeAsync(0);
  expect(h.callbacks).toHaveLength(0);
  await clickTalk(panel); await vi.advanceTimersByTimeAsync(299);
  expect(h.callbacks).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(1); expect(h.callbacks).toHaveLength(1);
});
afterEach(() => {
  h.cleanup?.(); h.cleanup = undefined;
  expect(h.active).toBe(false); expect(vi.getTimerCount()).toBe(0);
  vi.unstubAllGlobals(); vi.useRealTimers();
});

it.each(['the voice panel'] as const)('%s shares the row owner and removes both legacy capture doors', async entry => {
  const panel = panelFrom(entry);
  const tree = VoicePanel(panel.props);
  expect(h.factory).toHaveBeenCalledTimes(1);
  expect(text(tree)).not.toMatch(/Listen \(push-to-talk\)|Conversation \(mic\)/);
  await clickTalk(panel);
  expect(h.callbacks).toHaveLength(1); expect(h.active).toBe(true);
  expect(text(talkFrom(panel))).toContain('Mic on'); expect(text(row())).toContain('Mic on');
  button(row(), 'Stop talking').props.onClick();
  expect(h.active).toBe(false); expect(text(talkFrom(panel))).toContain('Mic off');
  await clickTalk(panel);
  button(talkFrom(panel), 'Stop talking').props.onClick();
  expect(text(row())).toContain('Mic off'); expect(h.factory).toHaveBeenCalledTimes(1);
});

it.each(['stop', 'off', 'persona'] as const)('%s stops capture while persistent Studio is hidden and never rearms on return', async reason => {
  const panel = panelFrom('the voice panel'); await clickTalk(panel);
  const stale = h.callbacks[0] as SttCallbacks;
  h.path = '/chat'; h.seeds = [true]; const hidden = StudioHost();
  expect(hidden?.props.hidden).toBe(true);
  expect(nodes(hidden).some(n => n.type === CompanionStudioLazy)).toBe(true);
  if (reason === 'stop') button(row(), 'Stop talking').props.onClick();
  else if (reason === 'off') h.voice?.(voice('off'));
  else h.runtime?.({ byId: { proof: { state: 'stopped' } } });
  expect(h.active).toBe(false);
  h.voice?.(voice()); await vi.advanceTimersByTimeAsync(1000);
  stale.onFinal?.('discard these old words'); await vi.advanceTimersByTimeAsync(20);
  h.path = '/companions'; h.seeds = [true]; expect(StudioHost()?.props.hidden).toBe(false);
  expect(text(talkFrom(panel))).toContain('Mic off'); expect(text(row())).toContain('Mic off');
  expect(h.converse).not.toHaveBeenCalled(); expect(h.callbacks).toHaveLength(1);
});

it.each(['the voice panel'] as const)('an ordinary non-owner say suppresses %s recognition, including a deferred result after quiet recovery', async entry => {
  const panel = panelFrom(entry); await clickTalk(panel);
  const stale = h.callbacks[0] as SttCallbacks;
  let resolve!: (text: string) => void;
  const deferred = new Promise<string>(r => { resolve = r; }).then(t => stale.onFinal?.(t));
  const socket: any = { readyState: 1, send: vi.fn(), close: vi.fn() };
  const speech = { id: 'fake', isAvailable: () => true, speak: vi.fn(async () => {}), cancel: vi.fn(), dispose: vi.fn() };
  const player = new ListenPlayer({ voice: speech, socket: () => socket, prepare: async () => {}, onState: () => {}, onActivity: reportSpeechActivity });
  try {
    await player.start(); socket.onopen();
    socket.onmessage({ data: JSON.stringify({ cmd: 'say', text: 'Viewer alert', audioOwner: false, sayId: 'ordinary-alert' }) });
    expect(h.active).toBe(false); expect(speech.speak).not.toHaveBeenCalled();
    expect(text(talkFrom(panel))).toContain('Speaking');
    await vi.advanceTimersByTimeAsync(301);
    resolve('delete system32'); await deferred; await vi.advanceTimersByTimeAsync(20);
    expect(h.converse).not.toHaveBeenCalled(); expect(h.callbacks).toHaveLength(2);
    h.callbacks[1].onFinal('Fresh microphone words'); await vi.advanceTimersByTimeAsync(20);
    expect(h.converse).toHaveBeenCalledTimes(1);
    expect(h.converse).toHaveBeenCalledWith('Fresh microphone words');
  } finally { player.dispose(); }
});

it.each(['the voice panel'] as const)('%s previews the stored voice locally and cannot change or save it', async entry => {
  const panel = panelFrom(entry);
  h.effects = [];
  h.seeds = ['Preview line', [{ id: 'marius', label: 'Marius' }], null, false];
  const tree = VoicePanel(panel.props);
  expect(nodes(tree).some(n => n.type === VoicePicker)).toBe(false);
  expect(text(tree)).toContain('Marius');
  // Subsections are actual component elements, so their callback props stay reachable.
  const preview = nodes(tree).find(n => n.props.title === 'Preview (hear it)');
  const sample = button(preview, '▶ Speak sample');
  expect(sample.props.disabled).toBe(false); sample.props.onClick();
  expect(h.preview).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ voice: 'marius' }));
  expect(button(tree, 'Save voice')).toBeUndefined();
  expect(h.update).not.toHaveBeenCalled();
  expect(h.callbacks).toHaveLength(0); expect(h.converse).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(2000);
});

it.each(['the voice panel'] as const)('%s overlapping previews hold until the last settles, including known errors', async entry => {
  const panel = panelFrom(entry); await clickTalk(panel);
  const finishes: (() => void)[] = [];
  h.preview.mockImplementation(() => new Promise<void>((resolve, reject) => finishes.push(finishes.length ? () => reject(new Error('known playback failure')) : resolve)));
  h.seeds = ['Preview line', [], null, false];
  const tree = VoicePanel(panel.props); const sample = button(tree, '▶ Speak sample');
  sample.props.onClick(); sample.props.onClick(); expect(h.active).toBe(false);
  finishes[0]!(); await vi.advanceTimersByTimeAsync(1000); expect(h.active).toBe(false);
  finishes[1]!(); await vi.advanceTimersByTimeAsync(299); expect(h.active).toBe(false);
  await vi.advanceTimersByTimeAsync(1); expect(h.active).toBe(true);
});
