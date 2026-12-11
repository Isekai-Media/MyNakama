import { afterEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ cleanups: [] as (() => void)[], refresh: vi.fn(), ticketed: false, minted: 0, mints: [] as ((url: string) => void)[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useEffect: (fn: () => () => void) => { mocks.cleanups.push(fn()); },
}));
// The window that holds the panel proof (`ticketed`) mints a ticket per connect; each mint waits until the test answers it.
vi.mock('../lib/daemon.ts', () => ({
  needsSocketTicket: () => mocks.ticketed,
  fullFeedUrl: (path = '/ws') => { mocks.minted++; return new Promise<string>(resolve => mocks.mints.push(resolve)).then(t => `${path}?ticket=${t}`); },
  daemonWsUrl: (path: string) => path,
}));
vi.mock('../store/panelRecovery.ts', () => ({ refreshPanel: mocks.refresh }));
import { useDaemonWs } from './useDaemonWs.ts';
class Socket {
  static OPEN = 1; static CONNECTING = 0; static instances: Socket[] = [];
  readyState = 0;
  listeners = new Map<string, (() => void)[]>();
  constructor(readonly url: string) { Socket.instances.push(this); }
  addEventListener(type: string, fn: () => void) { this.listeners.set(type, [...this.listeners.get(type) ?? [], fn]); }
  emit(type: string) { if (type === 'open') this.readyState = 1; for (const fn of this.listeners.get(type) ?? []) fn(); }
  close() { this.readyState = 3; this.emit('close'); }
}
afterEach(() => { mocks.cleanups.splice(0).forEach(fn => fn()); mocks.ticketed = false; mocks.minted = 0; mocks.mints = []; Socket.instances = []; vi.clearAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals(); });
it('refreshes once per recovered connection regardless of subscriber count or duplicate open', () => {
  vi.useFakeTimers(); vi.stubGlobal('WebSocket', Socket);
  useDaemonWs(); useDaemonWs();
  const first = Socket.instances[0]!; first.emit('open');
  expect(mocks.refresh).not.toHaveBeenCalled();
  first.close(); vi.advanceTimersByTime(500);
  const next = Socket.instances[1]!; next.emit('open'); next.emit('open');
  expect(mocks.refresh).toHaveBeenCalledTimes(1);
  next.close(); vi.advanceTimersByTime(1000); Socket.instances[2]!.emit('open');
  expect(mocks.refresh).toHaveBeenCalledTimes(2);
});
it('ignores a late open after final unmount and cancels reconnect', () => {
  vi.useFakeTimers(); vi.stubGlobal('WebSocket', Socket);
  useDaemonWs(); const first = Socket.instances[0]!; first.emit('open'); first.close();
  mocks.cleanups.pop()!(); first.emit('open'); vi.advanceTimersByTime(10000);
  expect(Socket.instances).toHaveLength(1); expect(mocks.refresh).not.toHaveBeenCalled();
});

// With the panel proof on, the daemon opens the full feed only on a one-use ticket.
const answer = async (i: number, ticket: string) => { mocks.mints[i]!(ticket); await Promise.resolve(); await Promise.resolve(); };
it('the proven window opens the full feed on a fresh ticket, and mints again for a reconnect', async () => {
  vi.useFakeTimers(); vi.stubGlobal('WebSocket', Socket); mocks.ticketed = true;
  useDaemonWs(); useDaemonWs();
  expect(mocks.minted).toBe(1); // the second user waits on the same mint
  expect(Socket.instances).toHaveLength(0);
  await answer(0, 'one');
  expect(Socket.instances.map(s => s.url)).toEqual(['/ws?ticket=one']);
  Socket.instances[0]!.emit('open'); Socket.instances[0]!.close();
  vi.advanceTimersByTime(500);
  expect(mocks.minted).toBe(2);
  await answer(1, 'two');
  expect(Socket.instances.map(s => s.url)).toEqual(['/ws?ticket=one', '/ws?ticket=two']);
});
it('a ticket that comes back after the last user left, or after the path changed, opens nothing', async () => {
  vi.useFakeTimers(); vi.stubGlobal('WebSocket', Socket); mocks.ticketed = true;
  useDaemonWs(); mocks.cleanups.pop()!();
  await answer(0, 'late');
  expect(Socket.instances).toHaveLength(0);
  useDaemonWs(['chat.message']); useDaemonWs();
  expect(mocks.minted).toBe(3);
  await answer(1, 'stale'); await answer(2, 'fresh');
  expect(Socket.instances.map(s => s.url)).toEqual(['/ws?ticket=fresh']);
});
