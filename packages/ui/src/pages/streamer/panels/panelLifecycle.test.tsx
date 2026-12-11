import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
const h = vi.hoisted(() => ({
  states: [] as any[], cursor: 0, cleanup: undefined as (() => void) | undefined,
  effects: false, spoken: undefined as ((value: unknown) => void) | undefined,
  event: undefined as ((value: unknown) => void) | undefined, connected: undefined as ((value: boolean) => void) | undefined,
  stopSpoken: vi.fn(), stopEvents: vi.fn(), order: [] as string[],
  history: vi.fn(), read: vi.fn(),
}));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const i = h.cursor++; if (!(i in h.states)) h.states[i] = typeof initial === 'function' ? initial() : initial;
    return [h.states[i], (value: any) => { h.states[i] = typeof value === 'function' ? value(h.states[i]) : value; }];
  },
  useEffect: (effect: () => () => void) => { if (!h.effects) { h.effects = true; h.cleanup = effect(); } },
}));
vi.mock('../../../components/spokenFeed.ts', () => ({
  subscribeSpoken: (receive: (value: unknown) => void) => { h.order.push('subscribe'); h.spoken = receive; return h.stopSpoken; },
  fetchSpokenHistory: (...args: unknown[]) => { h.order.push('history'); return h.history(...args); },
}));
vi.mock('../../chatWindow/useSpokenStrip.ts', () => ({ usePersonaNames: () => new Map() }));
vi.mock('./panelReads.ts', () => ({
  PANEL_READ_TIMEOUT_MS: 5000,
  panelRead: h.read,
  subscribePanelEvents: (receive: (value: unknown) => void, connected: (value: boolean) => void) => {
    h.event = receive; h.connected = connected; return h.stopEvents;
  },
}));
import { AiPanel } from './AiPanel.tsx';
import { EventsPanel } from './EventsPanel.tsx';
const utterance = { type: 'spoken.utterance', personaId: 'p', replyId: 'r', source: 'manual', phraseIndex: 0, startedAt: 10, text: 'one spoken line' };
const render = (Component = AiPanel) => { h.cursor = 0; return renderToStaticMarkup(<Component />); };
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
beforeEach(() => {
  h.states = []; h.effects = false; h.cleanup = undefined; h.order = []; vi.clearAllMocks(); vi.useFakeTimers();
  h.history.mockResolvedValue([]); h.read.mockResolvedValue({ speaking: false });
});
afterEach(() => { h.cleanup?.(); vi.useRealTimers(); });
it('subscribes before history, merges a late seed without duplicates and keeps all sources', async () => {
  let resolve!: (rows: unknown[]) => void; h.history.mockReturnValue(new Promise(r => { resolve = r; }));
  render(); expect(h.order).toEqual(['subscribe', 'history']);
  h.spoken!(utterance); resolve([utterance, { ...utterance, replyId: 'older', startedAt: 1, source: 'thought', text: 'a thought' }]); await flush();
  const html = render(); expect(html.split('one spoken line')).toHaveLength(2);
  // The glance shows the newest line only; the older thought is kept, not lost.
  // The one link into Memory moved with the AI into At a glance (was: under the AI card).
  expect(html).toContain('href="/memory"'); expect(html).toContain('<h3 class="type-subheader">AI</h3>');
  expect(html).not.toContain('a thought'); expect((h.states[0] as { replyId: string }[]).map(r => r.replyId).sort()).toEqual(['older', 'r']);
});
it('history failure leaves live lines usable and a speaking failure reads unknown', async () => {
  h.history.mockRejectedValue(new Error('offline')); h.read.mockRejectedValue(new Error('offline'));
  render(); await flush(); h.spoken!(utterance);
  const html = render(); expect(html).toContain('What it said before is unavailable'); expect(html).toContain('one spoken line'); expect(html).toMatch(/>Voice<\/dt><dd[^>]*>unknown</);
});
it('disconnect clears transient runtime and working claims; unmount aborts reads and all timers', async () => {
  render(); await flush();
  h.event!({ type: 'hello', personas: [{ personaId: 'p', state: 'running' }] });
  h.event!({ type: 'reply.working', personaId: 'p', chatId: 'c' }); expect(render()).toContain('1 being written');
  h.connected!(false); expect(render()).not.toContain('being written');
  const signal = h.read.mock.calls[0]![1] as AbortSignal;
  h.cleanup!(); h.cleanup = undefined; expect(signal.aborted).toBe(true);
  expect(h.stopSpoken).toHaveBeenCalledOnce(); expect(h.stopEvents).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0);
});
it('late responses and live callbacks cannot revive an unmounted AI panel', async () => {
  let resolve!: (value: unknown) => void; h.read.mockReturnValue(new Promise(r => { resolve = r; }));
  render(); h.cleanup!(); h.cleanup = undefined; const before = [...h.states];
  resolve({ speaking: true }); h.spoken!(utterance); await flush();
  expect(h.states).toEqual(before); expect(vi.getTimerCount()).toBe(0);
});
it('merges an alert arriving during history and plainly reports empty or unavailable history', async () => {
  let resolve!: (value: unknown) => void; h.read.mockReturnValue(new Promise(r => { resolve = r; }));
  expect(render(EventsPanel)).toContain('No alerts yet.');
  const event = { type: 'alert', platform: 'kick', kind: 'kicks', user: 'viewer', ts: 10, test: true };
  h.event!(event); resolve({ alerts: [event] }); await flush();
  const html = render(EventsPanel); expect(html.split('viewer')).toHaveLength(2); expect(html).toContain('Kick'); expect(html).toContain('Test');
});
it('the Events panel reads the history again when the socket opens, so an alert before the attach is shown', async () => {
  h.read.mockResolvedValue({ alerts: [] });
  render(EventsPanel); await flush();
  h.read.mockResolvedValue({ alerts: [{ type: 'alert', platform: 'twitch', kind: 'follow', user: 'before the socket', ts: 10 }] });
  h.connected!(true); await flush();
  expect(render(EventsPanel)).toContain('before the socket');
});
it('only the Events panel\'s latest history read settles its status, and an old read still adds its rows', async () => {
  const reads: { resolve: (value: unknown) => void; reject: (error: Error) => void }[] = [];
  h.read.mockImplementation(() => new Promise((resolve, reject) => { reads.push({ resolve, reject }); }));
  render(EventsPanel); h.connected!(true); expect(reads).toHaveLength(2);
  reads[1]!.reject(new Error('offline')); await flush();
  reads[0]!.resolve({ alerts: [{ type: 'alert', platform: 'twitch', kind: 'follow', user: 'old read', ts: 10 }] }); await flush();
  const html = render(EventsPanel); expect(html).toContain('old read'); expect(html).toContain('Alert history unavailable.');
});
