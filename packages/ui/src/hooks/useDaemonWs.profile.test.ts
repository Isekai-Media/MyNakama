/** `profile.changed` on the shared socket (desktop C5): the profile lands in its store and the streamer setup view is
 *  read again, so a setup the switch made due fills the window live (the gate reads the store, no remount). */
import { afterEach, expect, it, vi } from 'vitest';
import { useProfile } from '../store/profile.ts';
import { useStreamerSetup } from '../store/streamerSetup.ts';
import { setupShown } from '../lib/streamerSetup.ts';
import { streamerFacts } from '../lib/profile.ts';
import { factsSnapshot } from '../shell/moduleSnapshot.fixture.ts';
import { useDaemonWs } from './useDaemonWs.ts';

const effect = vi.hoisted(() => ({ cleanup: undefined as undefined | (() => void) }));
vi.mock('../lib/daemon.ts', () => ({ needsSocketTicket: () => false, fullFeedUrl: async (path = '/ws') => path, daemonWsUrl: (path: string) => 'ws://localhost' + path, daemonHttpUrl: (path: string) => path }));
const api = vi.hoisted(() => ({ view: { due: false } as Record<string, unknown> }));
vi.mock('../api/streamerSetup.ts', () => ({ getStreamerSetup: async () => api.view, patchStreamerSetup: async () => api.view }));
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useEffect: (callback: () => () => void) => { effect.cleanup = callback(); },
}));

class FakeSocket {
  static OPEN = 1;
  static CONNECTING = 0;
  static instances: FakeSocket[] = [];
  readyState = FakeSocket.OPEN;
  listeners = new Map<string, Array<(event: any) => void>>();
  constructor(readonly url: string) { FakeSocket.instances.push(this); }
  addEventListener(type: string, callback: (event: any) => void) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), callback]); }
  emit(type: string, data?: unknown) { for (const callback of this.listeners.get(type) ?? []) callback({ data: JSON.stringify(data) }); }
  close() { this.readyState = 3; this.emit('close'); }
}

afterEach(() => {
  effect.cleanup?.();
  effect.cleanup = undefined;
  FakeSocket.instances = [];
  useProfile.setState(useProfile.getInitialState());
  useStreamerSetup.setState(useStreamerSetup.getInitialState());
  vi.unstubAllGlobals();
});

it('a profile.changed to streamer stores the profile and reads the streamer setup view again', () => {
  vi.stubGlobal('WebSocket', FakeSocket);
  const load = vi.fn(async () => {});
  useStreamerSetup.setState({ load });
  useDaemonWs();
  FakeSocket.instances[0]!.emit('message', { type: 'profile.changed', profile: 'streamer' });
  expect(useProfile.getState().profile).toBe('streamer');
  expect(load).toHaveBeenCalledTimes(1);
});

// The gate's inputs as StreamerSetupGate reads them: "set up" from the facts, never "live".
const gate = () => setupShown({ setUp: streamerFacts(useProfile.getState().snapshot).setUp, due: useStreamerSetup.getState().view?.due ?? false, opened: useStreamerSetup.getState().opened });
const DUE = { due: true, done: [], overlayWorld: null, overlaySize: null, remaining: ['stage', 'obs', 'chat'] };

it('streamer set up (not live): the newly due setup reaches the gate\'s inputs with no remount', async () => {
  vi.stubGlobal('WebSocket', FakeSocket);
  useProfile.setState({ profile: 'desktop', snapshot: factsSnapshot({ streamerSetUp: false, streamingNow: false }) });
  useStreamerSetup.setState({ view: null });
  useDaemonWs();
  expect(gate()).toBe(false);
  api.view = DUE;
  FakeSocket.instances[0]!.emit('message', { type: 'profile.changed', profile: 'desktop', facts: { streamerSetUp: true, streamingNow: false, streamDrawIn: 'obs-scene' } });
  await vi.waitFor(() => expect(gate()).toBe(true));
  expect(useProfile.getState().profile).toBe('desktop');
});

it('set up, live then off: the setup due again still reaches the gate while not live', async () => {
  vi.stubGlobal('WebSocket', FakeSocket);
  useProfile.setState({ profile: 'streamer', snapshot: factsSnapshot({ streamerSetUp: true, streamingNow: true }) });
  useStreamerSetup.setState({ view: null });
  useDaemonWs();
  api.view = DUE;
  FakeSocket.instances[0]!.emit('message', { type: 'profile.changed', profile: 'desktop', facts: { streamerSetUp: true, streamingNow: false, streamDrawIn: 'obs-scene' } });
  await vi.waitFor(() => expect(gate()).toBe(true));
});

it('a profile.changed carrying facts moves the store\'s facts with no re-read (A2\'s Q4)', async () => {
  vi.stubGlobal('WebSocket', FakeSocket);
  const { factsSnapshot } = await import('../shell/moduleSnapshot.fixture.ts');
  const { streamerFacts } = await import('../lib/profile.ts');
  const fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
  useProfile.setState({ profile: 'streamer', snapshot: factsSnapshot({ streamerSetUp: true, streamingNow: true }) });
  useDaemonWs();
  FakeSocket.instances[0]!.emit('message', { type: 'profile.changed', profile: 'desktop', facts: { streamerSetUp: true, streamingNow: false, streamDrawIn: 'obs-scene' } });
  expect(useProfile.getState().profile).toBe('desktop');
  expect(streamerFacts(useProfile.getState().snapshot)).toEqual({ setUp: true, streamingNow: false });
  expect(fetchSpy.mock.calls.map((c) => String(c[0])).filter((u) => u.includes('/api/profile'))).toEqual([]);
});
