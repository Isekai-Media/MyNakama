import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ cleanup: undefined as (() => void) | undefined,
  receive: undefined as ((state: any) => void) | undefined, releaseVoice: vi.fn(), subscribeVoice: vi.fn(),
  callbacks: [] as any[], disposeCapture: vi.fn(), closeChannel: vi.fn(),
  follow: undefined as { store: unknown; actions: { start(): Promise<void> | void; stop(): void } } | undefined, unfollow: vi.fn() }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useEffect: (effect: () => () => void) => { h.cleanup = effect(); } }));
vi.mock('../api/avatar.ts', () => ({ getClis: async () => ({ clis: [{ personaId: 'p', role: 'main', state: 'running' }] }),
  getAvatarSpeaking: async () => ({ speaking: false, queued: 0 }), postAvatarCommand: async () => {}, postWarmCli: async () => {}, postConverse: vi.fn() }));
vi.mock('../api/personas.ts', () => ({ listPersonas: async () => [{ id: 'p', avatar: { enabled: true } }], getPersonaBrain: async () => ({ held: false }) }));
vi.mock('../api/settings.ts', () => ({ getSettings: async () => ({ settings: { conversation: { silenceMs: 10 } } }) }));
vi.mock('../lib/daemon.ts', () => ({ daemonHttpUrl: (path: string) => `http://127.0.0.1:3741${path}` }));
vi.mock('../api/voiceControl.ts', () => ({ subscribeVoiceControl: (receive: (state: any) => void) => { h.subscribeVoice(); h.receive = receive; return h.releaseVoice; } }));
vi.mock('../avatar/speech/stt.ts', () => ({ createSttProvider: () => ({ id: 'fake', isAvailable: () => true, start: (cb: any) => h.callbacks.push(cb), stop() {}, dispose: h.disposeCapture }) }));
vi.mock('../store/runtime.ts', () => ({ useRuntime: { subscribe: () => () => {} } }));
vi.mock('../store/connection.ts', () => ({ useConnection: { subscribe: () => () => {} } }));
vi.mock('./micWanted.ts', () => ({ followMicWanted: (store: unknown, actions: any) => { h.follow = { store, actions }; return h.unfollow; } }));
vi.mock('./VoicePlayer.tsx', () => ({ useListen: { subscribe: () => () => {}, getState: () => ({ connected: true }) } }));
import { TalkHost } from './TalkHost.tsx';
import { beginLocalAudition, useTalk, useTalkOwner, startTalk } from './talkState.ts';
let fixtureTime = Date.now();
beforeEach(() => { vi.useFakeTimers({ now: fixtureTime += 60_000 }); });
afterEach(() => { h.cleanup?.(); h.cleanup = undefined; vi.unstubAllGlobals(); vi.useRealTimers(); vi.clearAllMocks(); h.callbacks = []; });
it('a remounted owner still observes quiet grace when an audition settled before its subscription', async () => {
  vi.stubGlobal('BroadcastChannel', class { onmessage = null; postMessage() {} close() {} });
  const lease = beginLocalAudition(); lease.settle();
  TalkHost(); h.receive?.({ mode: 'on', changing: false, error: null, replies: [] });
  await vi.advanceTimersByTimeAsync(0); await startTalk();
  expect(h.callbacks).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(299); expect(h.callbacks).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(1); expect(h.callbacks).toHaveLength(1);
});
it('a new owner replays an existing audition and needs fresh grace after settlement', async () => {
  vi.stubGlobal('BroadcastChannel', class { onmessage = null; postMessage() {} close() {} });
  const lease = beginLocalAudition();
  try {
    TalkHost(); h.receive?.({ mode: 'on', changing: false, error: null, replies: [] });
    await vi.advanceTimersByTimeAsync(0); await startTalk(); expect(h.callbacks).toHaveLength(0);
    lease.settle(); await startTalk(); await vi.advanceTimersByTimeAsync(299); expect(h.callbacks).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1); expect(h.callbacks).toHaveLength(1);
  } finally { lease.settle(); }
});
it('subscribes once for the main owner, closes on unknown module state and tears down every subscription', async () => {
  vi.stubGlobal('BroadcastChannel', class { onmessage = null; postMessage() {} close = h.closeChannel; });
  TalkHost(); expect(h.subscribeVoice).toHaveBeenCalledTimes(1); expect(useTalkOwner.getState().present).toBe(true);
  expect(h.callbacks).toHaveLength(0);
  h.receive?.({ mode: 'on', changing: false, error: null, replies: [] });
  await vi.advanceTimersByTimeAsync(0); // Initial persona read completes before the enabled button can be pressed.
  await startTalk();
  expect(h.callbacks).toHaveLength(1); expect(useTalk.getState().micOn).toBe(true);
  h.receive?.(null); expect(useTalk.getState().micOn).toBe(false); expect(h.disposeCapture).toHaveBeenCalled();
  h.receive?.({ mode: 'muted', changing: false, error: null, replies: [] });
  expect(h.callbacks).toHaveLength(1); expect(useTalk.getState().micOn).toBe(false);
  h.cleanup?.(); h.cleanup = undefined;
  expect(h.releaseVoice).toHaveBeenCalledTimes(1); expect(h.closeChannel).toHaveBeenCalledTimes(1);
  expect(useTalkOwner.getState().present).toBe(false); expect(vi.getTimerCount()).toBe(0);
});
it('C7b: the daemon mic bit drives this owner: the follower gets the talk store and the controller, and is released on unmount', async () => {
  vi.stubGlobal('BroadcastChannel', class { onmessage = null; postMessage() {} close() {} });
  TalkHost(); h.receive?.({ mode: 'on', changing: false, error: null, replies: [] });
  expect(h.follow?.store).toBe(useTalk);
  await vi.advanceTimersByTimeAsync(0);
  await h.follow!.actions.start(); // the tray set it on
  expect(useTalk.getState().micOn).toBe(true); expect(h.callbacks).toHaveLength(1);
  h.follow!.actions.stop(); // the tray set it off
  expect(useTalk.getState().micOn).toBe(false); expect(h.disposeCapture).toHaveBeenCalled();
  h.cleanup?.(); h.cleanup = undefined;
  expect(h.unfollow).toHaveBeenCalledTimes(1);
});
