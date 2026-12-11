import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

const h = vi.hoisted(() => ({
  states: [] as unknown[], cursor: 0, deps: undefined as readonly unknown[] | undefined,
  cleanup: undefined as (() => void) | undefined, daemon: 'connected',
  read: vi.fn(async () => ({ health: { ok: true, version: '0.1.0', commit: 'dev' } })),
}));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const i = h.cursor++;
    if (!(i in h.states)) h.states[i] = initial;
    return [h.states[i], (value: unknown) => { h.states[i] = typeof value === 'function' ? value(h.states[i]) : value; }];
  },
  useEffect: (effect: () => () => void, deps: readonly unknown[]) => {
    if (!h.deps || deps.some((dep, i) => dep !== h.deps![i])) { h.cleanup?.(); h.deps = [...deps]; h.cleanup = effect(); }
  },
}));
vi.mock('../../store/connection.ts', () => ({ useConnection: (pick: (s: { daemon: string }) => unknown) => pick({ daemon: h.daemon }) }));
vi.mock('./glanceData.ts', () => ({ readGlance: h.read, HISTORY_LIMIT: 500 }));
vi.mock('./glanceControls.ts', () => ({ GLANCE_CONTROLS: [] }));
// The AI group has its own reads and its own test (panels/panelLifecycle); here it is a marker.
vi.mock('./panels/AiPanel.tsx', () => ({ AiPanel: () => <section data-ai-group="" /> }));
vi.mock('../chatWindow/TalkControl.tsx', () => ({ TalkControl: () => <div data-talk-control="shared-owner" /> }));
import { GlancePanel } from './GlancePanel.tsx';

const render = () => { h.cursor = 0; return renderToStaticMarkup(<GlancePanel />); };
beforeEach(() => { h.states = []; h.deps = undefined; h.cleanup = undefined; h.daemon = 'connected'; h.read.mockClear(); vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-06T18:00:00Z')); });
afterEach(() => { h.cleanup?.(); vi.useRealTimers(); });

it('does not mount a second Talk tile outside the shared Listen row', () => {
  expect(render()).not.toContain('data-talk-control="shared-owner"');
});

it('shows when the last read completed, and neither time nor reconnect triggers another read', async () => {
  render();
  await Promise.resolve();
  expect(render()).toContain('dateTime="2026-11-06T18:00:00.000Z"');
  expect(render()).toContain('Last read');
  await vi.advanceTimersByTimeAsync(60_000);
  h.daemon = 'disconnected'; render();
  h.daemon = 'connected';
  expect(render()).toContain('dateTime="2026-11-06T18:00:00.000Z"');
  expect(h.read).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});
