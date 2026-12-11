import { afterEach, expect, it, vi } from 'vitest';
import { useLifecycle } from './lifecycle.ts';

vi.mock('../lib/daemon.ts', () => ({ daemonHttpUrl: (path: string) => path }));
afterEach(() => { vi.unstubAllGlobals(); useLifecycle.setState({ byId: {}, transcriptByPersona: {} }); });

const opened = (ts: number, detail?: Record<string, unknown>) => ({ ts, kind: 'transcript_opened' as const, message: 'transcript opened', detail });
const lifecycleRead = (transcriptPath: string | null) => vi.fn(async (_url: string) => ({
  ok: true, status: 200, json: async () => ({ personaId: 'p1', state: 'running', transcriptPath, entries: [] }),
}));

it('a transcript_opened off the /ws stream has no path: the window reads it from the private lifecycle read', async () => {
  const fetcher = lifecycleRead('C:/home/.nakama/sessions/2026-12-01/p1-10-00-00.log');
  vi.stubGlobal('fetch', fetcher);
  useLifecycle.getState().push('p1', opened(1, {}));
  await vi.waitFor(() => expect(useLifecycle.getState().transcriptByPersona.p1).toBe('C:/home/.nakama/sessions/2026-12-01/p1-10-00-00.log'));
  expect(fetcher.mock.calls.map((c) => c[0])).toEqual(['/api/personas/p1/lifecycle']);
});

it('the read refused (a browser page has no panel proof): the last path stays and nothing throws', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401, json: async () => ({}) })));
  useLifecycle.getState().set('p1', [], 'C:/old.log');
  useLifecycle.getState().push('p1', opened(2));
  await new Promise((r) => setTimeout(r, 10));
  expect(useLifecycle.getState().transcriptByPersona.p1).toBe('C:/old.log');
});

it('an older daemon\'s event that still carries the path is taken as it is, with no read', () => {
  const fetcher = lifecycleRead(null);
  vi.stubGlobal('fetch', fetcher);
  useLifecycle.getState().push('p1', opened(3, { path: 'C:/from-event.log' }));
  expect(useLifecycle.getState().transcriptByPersona.p1).toBe('C:/from-event.log');
  expect(fetcher).not.toHaveBeenCalled();
});

it('a persona forgotten while the read was out does not come back', async () => {
  let answer!: () => void;
  vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => { answer = () => resolve({ ok: true, status: 200, json: async () => ({ transcriptPath: 'C:/late.log', entries: [] }) }); })));
  useLifecycle.getState().push('p1', opened(4));
  useLifecycle.getState().forget('p1');
  answer();
  await new Promise((r) => setTimeout(r, 10));
  expect(useLifecycle.getState().transcriptByPersona).toEqual({});
});
