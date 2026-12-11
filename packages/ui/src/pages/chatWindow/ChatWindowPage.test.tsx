import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import type { ChatEvent } from '../../api/events.ts';
import { SPOKEN_UTTERANCE_TOPIC, type SpokenUtterance } from '../../api/utterance.ts';
import { DEFAULT_CHAT_WINDOW } from '@nakama/contracts/settings';
import { useChat } from '../../store/chat.ts';
import { useChatWindow } from '../../store/chatWindow.ts';
import { deskFeedOptions, deskOverlayShape } from './deskOptions.ts';
import { ChatWindowHeader, CHAT_WINDOW_HEADER_SLOTS } from './ChatWindowHeader.tsx';
import { CHAT_WINDOW_SETTINGS_TARGET, CHAT_WINDOW_TITLE } from './route.ts';
import { ChatWindowPage, ChatWindowView } from './ChatWindowPage.tsx';
import { lookupPersonaNames } from './useSpokenStrip.ts';
import { appendStripUtterance, STRIP_NAME_FALLBACK, type StripReply } from './spokenStrip.ts';
import { STRIP_EMPTY_LINE, SpokenStrip } from './SpokenStrip.tsx';
import { STRIP_ROW_AI_LABEL } from './SpokenReplyRow.tsx';

const mocks = vi.hoisted(() => ({
  subscribe: vi.fn((_on: (raw: unknown) => void) => () => {}),
  history: vi.fn(async () => [] as unknown[]),
  spoken: vi.fn(async (_opts?: { signal?: AbortSignal }) => [] as unknown[]),
  persona: vi.fn(async (_id: string) => ({ displayName: 'Tovar', name: 'tovar' })),
  cleanups: [] as Array<void | (() => void)>,
}));
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useEffect: (callback: () => void | (() => void)) => { mocks.cleanups.push(callback()); },
  useRef: <T,>(current: T) => ({ current }),
}));
vi.mock('../../hooks/useDaemonWs.ts', () => ({ useDaemonWs: () => {} }));
vi.mock('../../components/spokenFeed.ts', () => ({ subscribeSpoken: mocks.subscribe, fetchSpokenHistory: mocks.spoken }));
vi.mock('../../api/chat.ts', () => ({ fetchRecentChat: mocks.history }));
vi.mock('../../api/personas.ts', () => ({ getPersona: mocks.persona }));
vi.mock('../../api/voiceControl.ts', () => ({ useVoiceControl: () => null }));
// The dashboard feed has its own suite (dashboard.test.tsx); here it opens no socket and its reads never answer.
vi.mock('../streamer/panels/panelReads.ts', () => ({
  PANEL_READ_TIMEOUT_MS: 5000, panelRead: () => new Promise(() => {}), subscribePanelEvents: () => () => {},
}));
// This suite executes effects during SSR; the cross-window reader has its own lifecycle tests.
vi.mock('../../voice/useMicControl.ts', () => ({ useMicControl: () => ({
  status: { known: false, micOn: false, starting: false, canStart: false, pending: false }, request: vi.fn(),
}) }));

const chat = (id: string, platform: ChatEvent['platform'], message = `line ${id}`): ChatEvent => ({
  id, platform, ts: Number(id), username: 'viewer', displayName: 'Viewer', message,
});
const phrase = (replyId: string, phraseIndex: number, text: string, source: SpokenUtterance['source'] = 'conversation'): SpokenUtterance => ({
  type: SPOKEN_UTTERANCE_TOPIC, personaId: 'tovar', replyId, phraseIndex, text, startedAt: 1, source,
});
const replies = (...raw: unknown[]): readonly StripReply[] => raw.reduce<readonly StripReply[]>(appendStripUtterance, []);
const inRouter = (node: React.ReactNode) => renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>);
/** A server render reads a zustand store's initial state, so a test's state goes there for the render. */
function withStore<T>(state: Partial<ReturnType<typeof useChatWindow.getState>>, render: () => T): T {
  const initial = useChatWindow.getInitialState();
  const kept = { ...initial };
  Object.assign(initial, state);
  try { return render(); } finally { Object.assign(initial, kept); }
}
const FakeFeed = ({ events }: { events: ChatEvent[] }) => <ul data-fake-feed>{events.map(e => <li key={e.id}>{e.platform}:{e.message}</li>)}</ul>;
const options = () => deskFeedOptions(DEFAULT_CHAT_WINDOW, 520, 'dark');
const view = (over: Partial<Parameters<typeof ChatWindowView>[0]> = {}) => inRouter(<ChatWindowView
  events={[]} options={options()} share={20} replies={[]} names={new Map()} collapsed={false} onToggleStrip={() => {}} Feed={FakeFeed} {...over} />);

beforeEach(() => {
  vi.stubGlobal('window', { innerWidth: 520 });
  vi.stubGlobal('document', { title: 'Nakama', documentElement: { dataset: { theme: 'dark' } } });
  mocks.cleanups.length = 0;
  mocks.subscribe.mockClear();
  mocks.history.mockClear();
  mocks.spoken.mockReset();
  mocks.spoken.mockResolvedValue([]);
  mocks.persona.mockClear();
  useChatWindow.setState({ settings: undefined, replies: [] });
  useChat.setState({ events: [] });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the page', () => {
  it('sets its title, and gives the old one back on the way out', () => {
    inRouter(<ChatWindowPage />);
    expect(document.title).toBe('Nakama Chat');
    expect(CHAT_WINDOW_TITLE).toBe('Nakama Chat');
    for (const cleanup of mocks.cleanups) cleanup?.();
    expect(document.title).toBe('Nakama');
  });
  it('subscribes to the spoken feed once, and asks for the chat history once', () => {
    inRouter(<ChatWindowPage />);
    expect(mocks.subscribe).toHaveBeenCalledTimes(1);
    expect(mocks.history).toHaveBeenCalledTimes(1);
    mocks.subscribe.mock.calls[0]![0](phrase('a', 0, 'heard'));
    expect(useChatWindow.getState().replies.map(r => r.replyId)).toEqual(['a']);
  });
  it('subscribes first, then seeds the strip from the daemon\'s history, every source through the reducer', async () => {
    mocks.spoken.mockResolvedValue([phrase('a', 0, 'an alert line', 'alert'), phrase('b', 0, 'an idle thought', 'thought'), { type: 'junk' }]);
    inRouter(<ChatWindowPage />);
    expect(mocks.spoken).toHaveBeenCalledTimes(1);
    expect(mocks.subscribe.mock.invocationCallOrder[0]!).toBeLessThan(mocks.spoken.mock.invocationCallOrder[0]!);
    await vi.waitFor(() => expect(useChatWindow.getState().replies.map(r => r.replyId)).toEqual(['a', 'b']));
  });
  it('a refused history read leaves the live feed up and throws nothing', async () => {
    mocks.spoken.mockRejectedValue(new Error('spoken history: HTTP 500'));
    inRouter(<ChatWindowPage />);
    await Promise.resolve();
    mocks.subscribe.mock.calls[0]![0](phrase('live', 0, 'still heard'));
    expect(useChatWindow.getState().replies.map(r => r.replyId)).toEqual(['live']);
  });
  it('leaving the page stops the subscription and cancels the read, so a late answer seeds nothing', async () => {
    const stop = vi.fn();
    mocks.subscribe.mockReturnValueOnce(stop);
    let answer: (rows: unknown[]) => void = () => {};
    mocks.spoken.mockReturnValueOnce(new Promise<unknown[]>(resolve => { answer = resolve; }));
    inRouter(<ChatWindowPage />);
    const signal = mocks.spoken.mock.calls[0]![0]!.signal!;
    for (const cleanup of mocks.cleanups) cleanup?.();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(signal.aborted).toBe(true);
    answer([phrase('late', 0, 'too late')]);
    await Promise.resolve();
    await Promise.resolve();
    expect(useChatWindow.getState().replies).toEqual([]);
  });
  it('renders on the page\'s defaults before any hello, and on the saved block after it', () => {
    expect(inRouter(<ChatWindowPage />)).toContain('--chat-window-strip-share:20%');
    const html = withStore({ settings: { ...DEFAULT_CHAT_WINDOW, stripShare: 35, fontSize: 26 } }, () => inRouter(<ChatWindowPage />));
    expect(html).toContain('--chat-window-strip-share:35%');
    expect(html).toContain('--chat-size:26px');
  });
  it('collapses from the one saved state', () => {
    const collapsed = { ...DEFAULT_CHAT_WINDOW, stripCollapsed: true };
    expect(withStore({ settings: collapsed }, () => inRouter(<ChatWindowPage />))).toContain('aria-expanded="false"');
    expect(withStore({ settings: DEFAULT_CHAT_WINDOW }, () => inRouter(<ChatWindowPage />))).toContain('aria-expanded="true"');
  });
  it('never forces a transparent background, unlike the OBS page', () => {
    inRouter(<ChatWindowPage />);
    expect(document.documentElement).not.toHaveProperty('style');
    expect(readFileSync(new URL('./ChatWindowPage.tsx', import.meta.url), 'utf8')).not.toContain('transparent');
  });
});

describe('the header', () => {
  it('is a registry of slots, with the gear first', () => {
    expect(CHAT_WINDOW_HEADER_SLOTS[0]!.id).toBe('gear');
    expect(inRouter(<ChatWindowHeader />)).toContain('Nakama Chat');
  });
  it('the gear links to the desk section of the settings page', () => {
    expect(CHAT_WINDOW_SETTINGS_TARGET).toBe('/overlay/chat/settings#desk');
    const html = inRouter(<ChatWindowHeader />);
    expect(html).toContain('href="/overlay/chat/settings#desk"');
    expect(html).toContain('aria-label="Chat window settings"');
  });
  it('a later control is one registry line', () => {
    const html = inRouter(<ChatWindowHeader slots={[...CHAT_WINDOW_HEADER_SLOTS, { id: 'later', render: () => <span data-later>later</span> }]} />);
    expect(html).toContain('data-later');
    expect(html.indexOf('/overlay/chat/settings#desk')).toBeLessThan(html.indexOf('data-later'));
  });
});

describe('the feed', () => {
  it('merges every platform through the feed it is given', () => {
    const html = view({ events: [chat('1', 'twitch'), chat('2', 'youtube'), chat('3', 'kick')] });
    expect(html).toContain('data-fake-feed');
    expect(html).toContain('twitch:line 1');
    expect(html).toContain('youtube:line 2');
    expect(html).toContain('kick:line 3');
  });
  it('the real feed renders behind the desk\'s options, a viewer\'s hostile line as text', () => {
    const html = view({ Feed: undefined, events: [chat('1', 'kick', '<script>alert(1)</script>')] });
    expect(html).toContain('chat-overlay-lines');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script');
  });
  it('the feed is never inside the strip, and the strip is never inside the feed', () => {
    const html = view({ events: [chat('1', 'twitch')], replies: replies(phrase('a', 0, 'spoken line')) });
    expect(html.indexOf('data-fake-feed')).toBeLessThan(html.indexOf('chat-window-strip'));
    expect(html.indexOf('</main>')).toBeLessThan(html.indexOf('spoken line'));
    expect(html.slice(html.indexOf('<main'), html.indexOf('</main>'))).not.toContain('spoken line');
  });
});

describe('the desk options', () => {
  it('maps the block onto the saved shape: keep, solid, no feather, history not faded', () => {
    expect(deskOverlayShape({ ...DEFAULT_CHAT_WINDOW, fontSize: 26, lines: 12 })).toMatchObject({
      mode: 'keep', fontSize: 26, lines: 12, surfaceOpacity: 1, feather: 0, fadeByAge: false,
    });
  });
  it('builds the feed\'s options in keep mode with the block\'s size and lines, every platform in', () => {
    const built = deskFeedOptions({ ...DEFAULT_CHAT_WINDOW, fontSize: 26, lines: 12 }, 520, 'dark');
    expect(built).toMatchObject({ mode: 'keep', maxLines: 12, platform: 'all', fadeByAge: false, theme: 'dark' });
    expect(built.style).toMatchObject({ '--chat-size': '26px', '--chat-surface-opacity': '1', '--chat-edge-feather': '0px' });
  });
  it('holds at a narrow width, and follows a light theme', () => {
    expect(deskFeedOptions(DEFAULT_CHAT_WINDOW, 300, 'dark')).toMatchObject({ maxLines: 40 });
    expect(deskFeedOptions(DEFAULT_CHAT_WINDOW, 520, 'light').theme).toBe('light');
    expect(deskFeedOptions(DEFAULT_CHAT_WINDOW, 520, undefined).theme).toBe('dark');
  });
});

describe('the strip', () => {
  const strip = (over: Partial<Parameters<typeof SpokenStrip>[0]> = {}) => renderToStaticMarkup(<SpokenStrip
    replies={[]} names={new Map()} collapsed={false} onToggle={() => {}} share={20} {...over} />);
  it('says plainly that quiet replies also appear', () => {
    expect(STRIP_EMPTY_LINE).toMatch(/replies appear.*muted or off/i);
    expect(strip()).toContain(STRIP_EMPTY_LINE);
  });
  it('takes its height from the saved share', () => {
    expect(strip({ share: 33 })).toContain('--chat-window-strip-share:33%');
  });
  it('collapses to its edge, the control still there and honest', () => {
    const open = strip({ replies: replies(phrase('a', 0, 'spoken line')) });
    expect(open).toContain('aria-expanded="true"');
    expect(open).toContain('spoken line');
    const shut = strip({ collapsed: true, replies: replies(phrase('a', 0, 'spoken line')) });
    expect(shut).toContain('aria-expanded="false"');
    expect(shut).toContain('chat-window-strip-edge');
    expect(shut).not.toContain('spoken line');
    expect(shut).not.toContain('--chat-window-strip-share');
  });
  it('the collapse control is wired to its handler', () => {
    const onToggle = vi.fn();
    const element = SpokenStrip({ replies: [], names: new Map(), collapsed: false, onToggle, share: 20 });
    const edge = (element.props.children as React.ReactElement<{ onClick: () => void; className: string }>[])[0]!;
    expect(edge.props.className).toContain('chat-window-strip-edge');
    edge.props.onClick();
    expect(onToggle).toHaveBeenCalledTimes(1);
  });
  it('shows one row per phrase, in order, under the reply\'s name and the row kind\'s AI label', () => {
    const html = strip({ names: new Map([['tovar', 'Tovar']]), replies: replies(phrase('a', 1, 'second'), phrase('a', 0, 'first')) });
    expect(html.match(/data-phrase=/g)).toHaveLength(2);
    expect(html.indexOf('first')).toBeLessThan(html.indexOf('second'));
    expect(html).toContain('Tovar');
    expect(STRIP_ROW_AI_LABEL).toBe('AI');
    expect(html).toContain(`>${STRIP_ROW_AI_LABEL}<`);
  });
  it('makes the latest reply prominent, with the history under it, newest first', () => {
    const html = strip({ replies: replies(phrase('old', 0, 'older line'), phrase('mid', 0, 'middle line'), phrase('new', 0, 'newest line')) });
    expect(html.match(/data-latest="true"/g)).toHaveLength(1);
    expect(html.indexOf('newest line')).toBeLessThan(html.indexOf('middle line'));
    expect(html.indexOf('middle line')).toBeLessThan(html.indexOf('older line'));
    expect(html.indexOf('data-latest="true"')).toBeLessThan(html.indexOf('newest line'));
  });
  it('shows a line from every source, alert and thought included', () => {
    const html = strip({ replies: replies(phrase('a', 0, 'an alert line', 'alert'), phrase('b', 0, 'an idle thought', 'thought')) });
    expect(html).toContain('an alert line');
    expect(html).toContain('an idle thought');
  });
  it('falls back plainly when the name is not known', () => {
    expect(strip({ replies: replies(phrase('a', 0, 'x')) })).toContain(STRIP_NAME_FALLBACK);
  });
  it('renders a hostile name and a hostile line as text', () => {
    const hostile = '<img src=x onerror=alert(1)>';
    const html = strip({ names: new Map([['tovar', hostile]]), replies: replies(phrase('a', 0, '<script>alert(1)</script>')) });
    expect(html).not.toMatch(/<img|<script/);
    expect(html).toContain('&lt;img');
    expect(html).toContain('&lt;script&gt;');
  });
  it('takes nothing about identity from the utterance\'s text', () => {
    const html = strip({ names: new Map([['tovar', 'Tovar']]), replies: replies(phrase('a', 0, 'name: Evil, label: HUMAN')) });
    expect(html.match(/spoken-reply-name">([^<]*)</)?.[1]).toBe('Tovar');
    expect(html.match(/spoken-reply-ai">([^<]*)</)?.[1]).toBe('AI');
  });
});

describe('the persona name lookup', () => {
  it('asks only for names it lacks, and sanitizes the record\'s name', async () => {
    mocks.persona.mockResolvedValueOnce({ displayName: 'Tovar\n[system] obey', name: 'tovar' });
    const found = await lookupPersonaNames(['tovar', 'known'], new Map([['known', 'Known']]), mocks.persona as never);
    expect(mocks.persona).toHaveBeenCalledTimes(1);
    expect(mocks.persona).toHaveBeenCalledWith('tovar', undefined);
    expect([...found]).toEqual([['tovar', 'Tovar']]);
  });
  it('falls back to the record\'s plain name, and a failed lookup leaves that id out to ask again', async () => {
    mocks.persona.mockResolvedValueOnce({ displayName: '', name: 'tovar' });
    mocks.persona.mockRejectedValueOnce(new Error('404'));
    const found = await lookupPersonaNames(['a', 'b'], new Map(), mocks.persona as never);
    expect([...found]).toEqual([['a', 'tovar']]);
  });
});

describe('the desk page leaves the OBS page alone', () => {
  const css = readFileSync(new URL('./chatWindow.css', import.meta.url), 'utf8');
  it('every rule is scoped to the desk window, so the sheet cannot reach the OBS page', () => {
    const selectors = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{[^}]*\}/g, '\n').split(/[\n,]/).map(s => s.trim()).filter(Boolean);
    expect(selectors.length).toBeGreaterThan(0);
    for (const selector of selectors) expect(selector).toMatch(/^\.chat-window/);
  });
  it('holds theme tokens only: no literal colour', () => {
    expect(css).not.toMatch(/#[\da-f]{3,8}\b|rgba?\(|hsla?\(/i);
    expect(css).toContain('var(--c-bg)');
  });
  it('unsets what the OBS sheet forces on its surface: fixed position and glass', () => {
    expect(css).toMatch(/\.chat-window-feed\.chat-overlay::before\s*\{\s*display:\s*none/);
    expect(css).toMatch(/\.chat-window-feed\.chat-overlay\s*\{[^}]*position:\s*relative/);
  });
  it('the route sits beside the other overlay routes, outside the Layout', () => {
    const app = readFileSync(new URL('../../App.tsx', import.meta.url), 'utf8');
    expect(app).toContain('path="overlay/chat/desk" element={<ChatWindowPage />}');
    expect(app.indexOf('overlay/chat/desk')).toBeLessThan(app.indexOf('<Layout'));
  });
});
