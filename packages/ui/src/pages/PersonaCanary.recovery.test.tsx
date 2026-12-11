import { afterEach, expect, it, vi } from 'vitest';
const effects = vi.hoisted(() => ({ cleanup: undefined as undefined | (() => void) }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => [initial, vi.fn()],
  useEffect: (fn: () => () => void) => { effects.cleanup = fn(); },
  useRef: (initial: unknown) => ({ current: initial }),
}));
vi.mock('../lib/daemon.ts', () => ({ daemonHttpUrl: (path: string) => path }));
import { PersonaCanary } from './PersonaCanary.tsx';
import { refreshPanel } from '../store/panelRecovery.ts';
afterEach(() => { effects.cleanup?.(); vi.unstubAllGlobals(); vi.useRealTimers(); });
it('refreshes the mounted CLI check once through central recovery, without running a self-check or adding a poll', async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn(async (url: string) => ({ ok: true, json: async () =>
    url === '/api/personas' ? [] : url.includes('cli-check') ? { held: true } : { events: [] } }));
  vi.stubGlobal('fetch', fetcher);
  PersonaCanary({ id: 'p' });
  await vi.advanceTimersByTimeAsync(0);
  const count = () => fetcher.mock.calls.filter(([url]) => url.includes('cli-check')).length;
  expect(count()).toBe(1); expect(vi.getTimerCount()).toBe(1);
  await refreshPanel();
  expect(count()).toBe(2); expect(vi.getTimerCount()).toBe(1);
  effects.cleanup?.(); effects.cleanup = undefined;
  await refreshPanel(); expect(count()).toBe(2); expect(vi.getTimerCount()).toBe(0);
  expect(fetcher.mock.calls.filter(([url]) => url.includes('cli-check')).every(call => (call as unknown as [string, RequestInit])[1].method === 'GET')).toBe(true);
});
