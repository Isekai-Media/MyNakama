import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import type { AlertEvent } from '@nakama/contracts/events';
import { DEFAULT_CHAT_WINDOW } from '@nakama/contracts/settings';

const h = vi.hoisted(() => ({
  cleanup: undefined as undefined | (() => void),
  event: undefined as undefined | ((raw: unknown) => void),
  connected: undefined as undefined | ((value: boolean) => void),
  stopEvents: vi.fn(), read: vi.fn(), order: [] as string[],
}));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useEffect: (effect: () => () => void) => { h.cleanup = effect(); },
}));
vi.mock('../streamer/panels/panelReads.ts', () => ({
  PANEL_READ_TIMEOUT_MS: 5000,
  panelRead: (...args: unknown[]) => { h.order.push(`read ${String(args[0])}`); return h.read(...args); },
  subscribePanelEvents: (receive: (raw: unknown) => void, connected: (value: boolean) => void) => {
    h.order.push('subscribe'); h.event = receive; h.connected = connected; return h.stopEvents;
  },
}));
vi.mock('../../hooks/useDaemonWs.ts', () => ({ useDaemonWs: () => {} }));
vi.mock('../../components/spokenFeed.ts', () => ({ subscribeSpoken: () => () => {}, fetchSpokenHistory: async () => [] }));
vi.mock('../../api/chat.ts', () => ({ fetchRecentChat: async () => [] }));
vi.mock('../../api/personas.ts', () => ({ getPersona: async () => ({ name: 'p' }) }));
vi.mock('../../api/voiceControl.ts', () => ({ useVoiceControl: () => null }));
vi.mock('../../voice/useMicControl.ts', () => ({ useMicControl: () => ({
  status: { known: false, micOn: false, starting: false, canStart: false, pending: false }, request: vi.fn(),
}) }));

import { ALERT_LIMIT, alertWord, readAlertHistory } from '../streamer/panels/alertFeed.ts';
import { aiState, EMPTY_AI_STATE, mouthLabel, SPEAKING_POLL_MS } from '../streamer/panels/aiState.ts';
import { EMPTY_DASHBOARD, useDashboard, useDashboardFeed } from './dashboard.ts';
import { CompanionStatus, EventsSection } from './Dashboard.tsx';
import { ChatWindowView } from './ChatWindowPage.tsx';
import { deskFeedOptions } from './deskOptions.ts';

const ALERTS_PATH = `/api/alerts?limit=${ALERT_LIMIT}`;
const SPEAKING_PATH = '/api/avatar/speaking';
const alert = (over: Partial<AlertEvent> = {}): AlertEvent => ({ type: 'alert', kind: 'follow', platform: 'twitch', user: 'viewer', ts: 10, ...over });
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const state = () => useDashboard.getState();
/** One answer per path, so the seed and the mouth read never share a reply. */
const answers = (alerts: unknown, speaking: unknown) => h.read.mockImplementation((path: string) =>
  path === SPEAKING_PATH ? (speaking instanceof Error ? Promise.reject(speaking) : Promise.resolve(speaking))
    : (alerts instanceof Error ? Promise.reject(alerts) : Promise.resolve(alerts)));

beforeEach(() => {
  h.cleanup = undefined; h.event = undefined; h.connected = undefined; h.order = [];
  vi.clearAllMocks(); vi.useFakeTimers();
  useDashboard.setState({ ...EMPTY_DASHBOARD });
  answers({ alerts: [] }, { speaking: false, queued: 0 });
});
afterEach(() => { h.cleanup?.(); vi.useRealTimers(); });

describe('gap 1: every alert and event, seeded and live', () => {
  it('subscribes before it reads the history, and reads the same route and cap as the Events panel', async () => {
    useDashboardFeed(); await flush();
    expect(h.order.indexOf('subscribe')).toBeLessThan(h.order.indexOf(`read ${ALERTS_PATH}`));
    expect(h.order.filter(step => step === `read ${ALERTS_PATH}`)).toHaveLength(1);
    expect(state().history).toBe('ready');
  });
  it('a window opened mid-stream shows what came before, and an alert that lands during the read appears once', async () => {
    let resolve!: (value: unknown) => void;
    h.read.mockImplementation((path: string) => path === SPEAKING_PATH ? Promise.resolve({ speaking: false })
      : new Promise(r => { resolve = r; }));
    useDashboardFeed();
    expect(state().history).toBe('loading');
    h.event!(alert({ ts: 20, user: 'live' }));
    resolve({ alerts: [alert({ ts: 5, user: 'before' }), alert({ ts: 20, user: 'live' })] }); await flush();
    expect(state().alerts.map(a => a.user)).toEqual(['before', 'live']);
  });
  it.each([
    ['twitch', 'follow'], ['twitch', 'sub'], ['twitch', 'resub'], ['twitch', 'giftsub'], ['twitch', 'raid'], ['twitch', 'cheer'],
    ['youtube', 'follow'], ['youtube', 'member'], ['youtube', 'resub'], ['youtube', 'giftsub'], ['youtube', 'superchat'],
    ['kick', 'follow'], ['kick', 'sub'], ['kick', 'resub'], ['kick', 'giftsub'], ['kick', 'kicks'],
    ['unknown', 'follow'],
  ] as const)('keeps a live %s %s, every kind the daemon publishes', (platform, kind) => {
    useDashboardFeed();
    h.event!(alert({ platform, kind }));
    expect(state().alerts).toHaveLength(1);
    const html = renderToStaticMarkup(<EventsSection alerts={state().alerts} connected history="ready" />);
    expect(html).toContain('viewer'); expect(html).toContain(alertWord(kind));
  });
  it('a kind it has no word for is still a row, never dropped, and a name on Object is not a word', () => {
    useDashboardFeed();
    h.event!(alert({ kind: 'hypetrain' })); h.event!(alert({ kind: 'constructor', ts: 11 }));
    expect(state().alerts).toHaveLength(2);
    expect(alertWord('hypetrain')).toBe('alert'); expect(alertWord('constructor')).toBe('alert'); expect(alertWord('raid')).toBe('raid');
  });
  it('an alert the companion never speaks about is shown all the same, with its test mark', () => {
    useDashboardFeed();
    h.event!(alert({ speak: false, test: true, kind: 'raid', params: { amount: 12 } }));
    const html = renderToStaticMarkup(<EventsSection alerts={state().alerts} connected history="ready" />);
    expect(html).toContain('viewer'); expect(html).toContain('Test'); expect(html).toContain('12');
  });
  it('a refused history read says so and leaves the live feed up', async () => {
    answers(new Error('offline'), { speaking: false });
    useDashboardFeed(); await flush();
    expect(state().history).toBe('unavailable');
    h.event!(alert());
    expect(state().alerts).toHaveLength(1);
    expect(renderToStaticMarkup(<EventsSection alerts={state().alerts} connected history="unavailable" />)).toMatch(/Earlier events unavailable/);
  });
  it('a malformed history is unavailable, never an empty list read as quiet', async () => {
    answers({ alerts: 'none' }, { speaking: false });
    useDashboardFeed(); await flush();
    expect(state().history).toBe('unavailable');
    await expect(readAlertHistory(new AbortController().signal)).rejects.toThrow('invalid alert history');
  });
  it('an alert that lands after the first snapshot and before the socket opens is shown: the first open reads again', async () => {
    useDashboardFeed(); await flush();
    expect(state().history).toBe('ready'); expect(state().alerts).toHaveLength(0);
    answers({ alerts: [alert({ ts: 42, user: 'before the socket' })] }, { speaking: false });
    h.connected!(true); await flush();
    expect(h.order.filter(step => step === `read ${ALERTS_PATH}`)).toHaveLength(2);
    expect(state().alerts.map(a => a.user)).toEqual(['before the socket']);
  });
  it('after the socket drops and returns it reads the history again, so nothing from the gap is missed', async () => {
    useDashboardFeed(); await flush();
    h.connected!(true); await flush();
    expect(h.order.filter(step => step === `read ${ALERTS_PATH}`)).toHaveLength(2);
    h.connected!(false);
    expect(state().connected).toBe(false);
    answers({ alerts: [alert({ ts: 99, user: 'during the gap' })] }, { speaking: false });
    h.connected!(true); await flush();
    expect(h.order.filter(step => step === `read ${ALERTS_PATH}`)).toHaveLength(3);
    expect(state().alerts.map(a => a.user)).toEqual(['during the gap']);
    expect(state().connected).toBe(true);
  });
  describe('only the latest history read settles the status; rows from any valid read still merge', () => {
    /** Each history read stays open until the test settles it, in the order the test chooses. */
    const held = () => {
      const reads: { resolve: (value: unknown) => void; reject: (error: Error) => void }[] = [];
      h.read.mockImplementation((path: string) => path === SPEAKING_PATH ? Promise.resolve({ speaking: false })
        : new Promise((resolve, reject) => { reads.push({ resolve, reject }); }));
      return reads;
    };
    it('an old success after a new failure keeps the warning and still adds its rows', async () => {
      const reads = held();
      useDashboardFeed(); h.connected!(true);
      expect(reads).toHaveLength(2);
      reads[1]!.reject(new Error('offline')); await flush();
      expect(state().history).toBe('unavailable');
      reads[0]!.resolve({ alerts: [alert({ user: 'old read' })] }); await flush();
      expect(state().alerts.map(a => a.user)).toEqual(['old read']);
      expect(state().history).toBe('unavailable');
    });
    it('an old failure after a new success leaves no stale warning', async () => {
      const reads = held();
      useDashboardFeed(); h.connected!(true);
      reads[1]!.resolve({ alerts: [alert({ user: 'new read' })] }); await flush();
      expect(state().history).toBe('ready');
      reads[0]!.reject(new Error('offline')); await flush();
      expect(state().history).toBe('ready');
      expect(state().alerts.map(a => a.user)).toEqual(['new read']);
    });
  });
  it('says when the live feed is down, and says nothing extra when all is well', () => {
    expect(renderToStaticMarkup(<EventsSection alerts={[]} connected={false} history="ready" />)).toMatch(/Live feed disconnected/);
    const calm = renderToStaticMarkup(<EventsSection alerts={[]} connected history="ready" />);
    expect(calm).not.toMatch(/disconnected|unavailable/); expect(calm).toContain('No alerts yet.');
  });
  it('renders a hostile viewer name as text only', () => {
    const html = renderToStaticMarkup(<EventsSection alerts={[alert({ user: '<img src=x onerror=alert(1)>' })]} connected history="ready" />);
    expect(html).toContain('&lt;img'); expect(html).not.toContain('<img');
  });
});

describe('gap 2: the companion\'s live status', () => {
  it('reads the mouth on the named interval, from the route the AI card reads', async () => {
    answers({ alerts: [] }, { speaking: true, queued: 1 });
    useDashboardFeed(); await flush();
    expect(state().speaking).toBe(true);
    answers({ alerts: [] }, { speaking: false, queued: 0 });
    await vi.advanceTimersByTimeAsync(SPEAKING_POLL_MS);
    expect(state().speaking).toBe(false);
    expect(h.order.filter(step => step === `read ${SPEAKING_PATH}`)).toHaveLength(2);
  });
  it('a failed or malformed mouth read is unknown, never a guess', async () => {
    answers({ alerts: [] }, new Error('offline'));
    useDashboardFeed(); await flush();
    expect(state().speaking).toBeNull();
    answers({ alerts: [] }, { speaking: 'yes' });
    await vi.advanceTimersByTimeAsync(SPEAKING_POLL_MS);
    expect(state().speaking).toBeNull();
    expect(mouthLabel(null)).toBe('unknown'); expect(mouthLabel(true)).toBe('Speaking'); expect(mouthLabel(false)).toBe('Not speaking');
  });
  it('follows the hello, a persona\'s state and a pending chat reply through the AI card\'s own reducer', () => {
    useDashboardFeed();
    const events = [{ type: 'hello', personas: [{ personaId: 'p', state: 'running' }] }, { type: 'reply.working', personaId: 'p', chatId: 'c' }];
    for (const event of events) h.event!(event);
    expect(state().ai).toEqual(events.reduce(aiState, EMPTY_AI_STATE));
    expect(state().ai.working).toHaveLength(1);
    h.event!({ type: 'reply.sent', personaId: 'p', chatId: 'c' });
    expect(state().ai.working).toHaveLength(0);
  });
  it('a dropped socket clears what it can no longer vouch for', () => {
    useDashboardFeed();
    h.event!({ type: 'hello', personas: [{ personaId: 'p', state: 'running' }] });
    h.connected!(false);
    expect(state().ai).toBe(EMPTY_AI_STATE);
  });
  it('shows the mouth, the persona that is on by its name, and a pending reply', () => {
    let ai = aiState(EMPTY_AI_STATE, { type: 'hello', personas: [{ personaId: 'p', state: 'running' }, { personaId: 'off', state: 'stopped' }] });
    ai = aiState(ai, { type: 'reply.working', personaId: 'p', chatId: 'c' });
    const html = renderToStaticMarkup(<CompanionStatus ai={ai} speaking names={new Map([['p', 'Tovar']])} />);
    expect(html).toContain('Speaking'); expect(html).toContain('Tovar'); expect(html).toContain('running');
    expect(html).toMatch(/1 chat reply pending/); expect(html).not.toContain('off');
  });
  it('never invents a state: unknown before the hello, and plainly none when no persona is on', () => {
    const before = renderToStaticMarkup(<CompanionStatus ai={EMPTY_AI_STATE} speaking={null} names={new Map()} />);
    expect(before).toMatch(/Mouth: unknown/); expect(before).toMatch(/Persona: unknown/); expect(before).not.toMatch(/Listening|Idle|pending/);
    const none = aiState(EMPTY_AI_STATE, { type: 'hello', personas: [{ personaId: 'off', state: 'stopped' }] });
    expect(renderToStaticMarkup(<CompanionStatus ai={none} speaking={false} names={new Map()} />)).toContain('No persona is on');
  });
  it('a persona with no known name shows its own id as text, a hostile one included', () => {
    const ai = aiState(EMPTY_AI_STATE, { type: 'hello', personas: [{ personaId: '<b>x</b>', state: 'error' }] });
    const html = renderToStaticMarkup(<CompanionStatus ai={ai} speaking={false} names={new Map()} />);
    expect(html).not.toContain('<b>'); expect(html).toContain('error');
  });
});

describe('the feed\'s lifecycle', () => {
  it('leaving stops the socket, aborts the reads, owns its timer, and a late answer changes nothing', async () => {
    let resolve!: (value: unknown) => void;
    h.read.mockImplementation(() => new Promise(r => { resolve = r; }));
    useDashboardFeed();
    h.event!({ type: 'hello', personas: [{ personaId: 'p', state: 'running' }] });
    const signal = h.read.mock.calls[0]![1] as AbortSignal;
    const live = h.event!;
    h.cleanup!(); h.cleanup = undefined;
    expect(signal.aborted).toBe(true); expect(h.stopEvents).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0);
    expect(state().ai).toBe(EMPTY_AI_STATE); expect(state().speaking).toBeNull(); expect(state().connected).toBe(false);
    const before = { ...state() };
    resolve({ speaking: true, alerts: [alert()] }); live(alert({ ts: 77 })); await flush();
    expect(state()).toEqual(before); expect(vi.getTimerCount()).toBe(0);
  });
  it('the rows outlive a visit to the gear: the store keeps them and the next visit merges, never doubles', async () => {
    answers({ alerts: [alert()] }, { speaking: false });
    useDashboardFeed(); await flush();
    h.cleanup!(); h.cleanup = undefined;
    expect(state().alerts).toHaveLength(1);
    useDashboardFeed(); await flush();
    expect(state().alerts).toHaveLength(1);
  });
});

describe('the window', () => {
  const view = (dashboard = EMPTY_DASHBOARD) => renderToStaticMarkup(<MemoryRouter><ChatWindowView events={[]}
    options={deskFeedOptions(DEFAULT_CHAT_WINDOW, 520, 'dark')} share={20} replies={[]} names={new Map()} collapsed={false}
    onToggleStrip={() => {}} dashboard={dashboard} Feed={() => <ul data-fake-feed />} /></MemoryRouter>);
  it('fits both under the header: the status, the chat, the events, then the strip, nothing inside another', () => {
    const html = view({ ...EMPTY_DASHBOARD, alerts: [alert({ user: 'raider', kind: 'raid' })] });
    const at = (mark: string) => { const i = html.indexOf(mark); expect(i, mark).toBeGreaterThan(-1); return i; };
    expect(at('</header>')).toBeLessThan(at('chat-window-status'));
    expect(at('chat-window-status')).toBeLessThan(at('<main'));
    expect(at('</main>')).toBeLessThan(at('chat-window-events'));
    expect(at('chat-window-events')).toBeLessThan(at('chat-window-strip'));
    expect(at('raider')).toBeGreaterThan(at('</main>')); expect(at('raider')).toBeLessThan(at('chat-window-strip'));
  });
  it('the page hands the store\'s state to the view', async () => {
    const { ChatWindowPage } = await import('./ChatWindowPage.tsx');
    vi.stubGlobal('window', { innerWidth: 520 });
    vi.stubGlobal('document', { title: 'Nakama', documentElement: { dataset: { theme: 'dark' } } });
    const initial = useDashboard.getInitialState(); const kept = { ...initial };
    Object.assign(initial, { alerts: [alert({ user: 'from the store' })], speaking: true });
    try {
      const html = renderToStaticMarkup(<MemoryRouter><ChatWindowPage /></MemoryRouter>);
      expect(html).toContain('from the store'); expect(html).toContain('Mouth: Speaking');
    } finally { Object.assign(initial, kept); vi.unstubAllGlobals(); }
  });
  it('names its interval and its caps, and its styles hold no literal size the sheet does not name', () => {
    expect(SPEAKING_POLL_MS).toBe(1000); expect(ALERT_LIMIT).toBe(200);
    const css = readFileSync(new URL('./chatWindow.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.chat-window-events\s*\{[^}]*max-height:\s*var\(--chat-window-events-share\)/);
    expect(css).toMatch(/--chat-window-events-share:/);
  });
});
