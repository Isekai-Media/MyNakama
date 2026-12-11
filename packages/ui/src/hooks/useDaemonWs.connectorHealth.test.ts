/** `connector.health` on the shared socket: the flags land in
 *  their store and each change bumps its revision, which the Spellbook tab re-reads on. */
import { afterEach, expect, it, vi } from 'vitest';
import { useConnectorHealth } from '../store/connectorHealth.ts';
import { useDaemonWs } from './useDaemonWs.ts';

const effect = vi.hoisted(() => ({ cleanup: undefined as undefined | (() => void) }));
vi.mock('../lib/daemon.ts', () => ({ needsSocketTicket: () => false, fullFeedUrl: async (path = '/ws') => path, daemonWsUrl: (path: string) => 'ws://localhost' + path, daemonHttpUrl: (path: string) => path }));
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
  useConnectorHealth.setState(useConnectorHealth.getInitialState());
  vi.unstubAllGlobals();
});

it('each connector.health event is stored and bumps the revision the tab re-reads on', () => {
  vi.stubGlobal('WebSocket', FakeSocket);
  useDaemonWs();
  const socket = FakeSocket.instances[0]!;
  expect(useConnectorHealth.getState()).toMatchObject({ revision: 0, health: undefined });
  socket.emit('message', { type: 'connector.health', health: { obs: false, streamerbot: true } });
  expect(useConnectorHealth.getState()).toMatchObject({ revision: 1, health: { obs: false, streamerbot: true } });
  socket.emit('message', { type: 'connector.health', health: { obs: true, streamerbot: true } });
  expect(useConnectorHealth.getState()).toMatchObject({ revision: 2, health: { obs: true, streamerbot: true } });
});
