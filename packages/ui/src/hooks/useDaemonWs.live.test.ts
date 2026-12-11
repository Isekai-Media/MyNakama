/** Energy display syncs (2026-11-20): the daemon's `companion.live` event reaches the settings store on the
 *  shared socket, so every page that shows the energy row follows the energy the companion is actually in. */
import { afterEach, expect, it, vi } from 'vitest';
import { useSettings } from '../store/settings.ts';
import { useDaemonWs } from './useDaemonWs.ts';

const effect = vi.hoisted(() => ({ cleanup: undefined as undefined | (() => void) }));
vi.mock('../lib/daemon.ts', () => ({ needsSocketTicket: () => false, fullFeedUrl: async (path = '/ws') => path, daemonWsUrl: (path: string) => 'ws://localhost' + path, daemonHttpUrl: (path: string) => path }));
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useEffect: (callback: () => () => void) => { effect.cleanup = callback(); },
}));

class FakeSocket {
  static OPEN = 1;
  static CONNECTING = 0;
  static instances: FakeSocket[] = [];
  readyState = FakeSocket.OPEN;
  listeners = new Map<string, Array<(event: any) => void>>();
  constructor(readonly url: string) { FakeSocket.instances.push(this); }
  addEventListener(type: string, callback: (event: any) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), callback]);
  }
  emit(type: string, data?: unknown) { for (const callback of this.listeners.get(type) ?? []) callback({ data: JSON.stringify(data) }); }
  close() { this.readyState = 3; this.emit('close'); }
}

afterEach(() => {
  effect.cleanup?.();
  effect.cleanup = undefined;
  FakeSocket.instances = [];
  useSettings.setState({ snapshot: null, error: null });
  vi.unstubAllGlobals();
});

it('red from the walk: "go idle" lands as companion.live and the shown energy follows; the saved Hyper stays', () => {
  vi.stubGlobal('WebSocket', FakeSocket);
  const companion = { energy: 'hyper' } as never;
  useSettings.setState({ snapshot: { settings: { companion } as never, botUsernames: { configured: [], learned: [] }, sbState: 'connected' } });
  useDaemonWs();
  FakeSocket.instances[0]!.emit('message', { type: 'companion.live', live: { energy: 'idle' } });
  expect(useSettings.getState().snapshot?.live).toEqual({ energy: 'idle' });
  expect(useSettings.getState().snapshot?.settings.companion?.energy).toBe('hyper');
  FakeSocket.instances[0]!.emit('message', { type: 'companion.live', live: { energy: null } });
  expect(useSettings.getState().snapshot?.live).toEqual({ energy: null });
});

it('the distance axis: the level the body is at lands with companion.live, beside the energy, and between stops is null', () => {
  vi.stubGlobal('WebSocket', FakeSocket);
  useSettings.setState({ snapshot: { settings: { companion: {} } as never, botUsernames: { configured: [], learned: [] }, sbState: 'connected' } });
  useDaemonWs();
  FakeSocket.instances[0]!.emit('message', { type: 'companion.live', live: { energy: null, distance: { level: 'close_up', connected: true } } });
  expect(useSettings.getState().snapshot?.live?.distance).toEqual({ level: 'close_up', connected: true });
  FakeSocket.instances[0]!.emit('message', { type: 'companion.live', live: { energy: 'idle', distance: { level: null, connected: true } } });
  expect(useSettings.getState().snapshot?.live).toEqual({ energy: 'idle', distance: { level: null, connected: true } });
});

it('the live range: a range the brain set lands with companion.live, with what the companion can reach; the saved range stays', () => {
  vi.stubGlobal('WebSocket', FakeSocket);
  useSettings.setState({ snapshot: { settings: { companion: { range: 'everywhere' } } as never, botUsernames: { configured: [], learned: [] }, sbState: 'connected' } });
  useDaemonWs();
  const reach = { flies: true, ranges: ['everywhere', 'ground', 'air'], energies: ['idle', 'calm', 'lively', 'hyper'], distances: ['default', 'far'] };
  FakeSocket.instances[0]!.emit('message', { type: 'companion.live', live: { energy: null, distance: { level: 'default', connected: true }, range: 'air', reach } });
  expect(useSettings.getState().snapshot?.live?.range).toBe('air');
  expect(useSettings.getState().snapshot?.live?.reach).toEqual(reach);
  expect(useSettings.getState().snapshot?.settings.companion?.range).toBe('everywhere');
});
