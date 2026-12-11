import { expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { NAV } from '../../lib/nav.ts';
import { STREAMER_HUB } from '../../lib/profile.ts';
import { loadSectionOpen, saveSectionOpen } from '@nakama/kit';
import { STREAMER_PANELS } from './panels.ts';
import { Streamer } from './Streamer.tsx';
import { ChatPanel } from './ChatPanel.tsx';
import { ChatMessageRow } from '../../components/ChatMessageRow.tsx';
import { GlanceTiles } from './GlanceTiles.tsx';
import { readGlance } from './glanceData.ts';
import { glanceSummary } from '../../adapters/streamer.ts';

// The server render reads a store's initial state, so the daemon's state is set through the hook.
const conn = vi.hoisted(() => ({ daemon: 'connected' }));
vi.mock('../../store/connection.ts', async (original) => {
  const real = await original<typeof import('../../store/connection.ts')>();
  return { ...real, useConnection: (pick: (s: unknown) => unknown) => real.useConnection((s) => pick({ ...s, daemon: conn.daemon })) };
});
// main.tsx resolves this before rendering; the static renderer has no browser origin.
vi.mock('../../lib/daemon.ts', () => ({
  isTauri: () => false,
  daemonHttpUrl: (path: string) => `http://127.0.0.1:3742${path}`,
}));

it('renames the nav and keeps it hidden on the desktop profile', () => {
  expect(NAV.find(n => n.to === '/streamer')).toEqual({ to: '/streamer', label: 'Streamer', icon: 'broadcast', needs: STREAMER_HUB });
  expect(NAV.some(n => n.to === '/chat')).toBe(false);
  const app = readFileSync(new URL('../../App.tsx', import.meta.url), 'utf8');
  expect(app).toContain('path="streamer" element={<Streamer />}');
  expect(app).toContain('path="chat" element={<Navigate to="/streamer" replace />}');
});

it('takes a new panel as one registry entry, with a stable collapse id', () => {
  // The AI card folds into At a glance, Read events out loud into Events and alerts.
  expect(STREAMER_PANELS.map(p => p.title)).toEqual(['At a glance', 'Overlays for your scene', 'Chat', 'Events and alerts']);
  const html = renderToStaticMarkup(<MemoryRouter><Streamer panels={[{ id: 'new-panel', title: 'Future', Component: () => <p>new body</p> }]} /></MemoryRouter>);
  expect(html).toContain('data-section="new-panel"');
  expect(html).toContain('new body');
});

it('puts At a glance alone as the full-width top row and the detail cards in the card columns under it', () => {
  expect(STREAMER_PANELS.filter(p => p.top).map(p => p.id)).toEqual(['streamer.glance']);
  const html = renderToStaticMarkup(<MemoryRouter><Streamer panels={[
    { id: 'top-card', title: 'Top', top: true, Component: () => <p>top body</p> },
    { id: 'detail-card', title: 'Detail', Component: () => <p>detail body</p> },
  ]} /></MemoryRouter>);
  const columns = html.indexOf('data-kit="card-columns"');
  expect(columns).toBeGreaterThan(html.indexOf('data-section="top-card"'));
  expect(columns).toBeLessThan(html.indexOf('data-section="detail-card"'));
  expect(html).not.toMatch(/col-span/);
});

// 2026-11-23 (F6): "collapse a card, the card that's underneath it should move to the top". A grid of rows keeps
// a row as tall as its tallest card; a column that is its own stack closes up.
it('never lays the detail cards out as a grid of rows: each column is its own stack', () => {
  const html = renderToStaticMarkup(<MemoryRouter><Streamer panels={['a', 'b', 'c'].map((id) => ({ id, title: id, Component: () => <p>{id} body</p> }))} /></MemoryRouter>);
  expect(html).not.toContain('xl:grid-cols-2 2xl:grid-cols-3');
  expect(html).toMatch(/data-kit="card-column" class="flex flex-col gap-gutter min-w-0"/);
});

// 2026-11-23 (F7): one base card, and it folds; the screen draws no fold button of its own.
it('each panel is the kit card, folding from its own header and remembered under the registry id', () => {
  const html = renderToStaticMarkup(<MemoryRouter><Streamer panels={[{ id: 'p1', title: 'Future', Component: () => <p>body</p> }]} /></MemoryRouter>);
  expect(html).toMatch(/<section data-kit="card" data-section="p1"[^>]*><details open=""/);
  expect(html).not.toMatch(/aria-label="(Collapse|Expand) Future"/);
});

// 2026-11-23 (F5): "a collapsed version, maybe with just some check marks or just important information".
it('a closed panel unmounts its body and says its summary in the header instead', () => {
  const values = new Map<string, string>([['nakama.section.p1', 'closed']]);
  vi.stubGlobal('window', { localStorage: { getItem: (k: string) => values.get(k) ?? null, setItem: () => undefined } });
  try {
    const panels = [{ id: 'p1', title: 'Glance', top: true, Component: () => <p>the body</p>, Summary: () => <i>the summary</i> }, { id: 'p2', title: 'Open one', Component: () => <p>open body</p>, Summary: () => <i>unused</i> }];
    const html = renderToStaticMarkup(<MemoryRouter><Streamer panels={panels} /></MemoryRouter>);
    expect(html).not.toContain('the body');
    expect(html).toMatch(/data-kit="card-collapsed"[^>]*><i>the summary<\/i>/);
    expect(html).toContain('open body');
    expect(html).not.toContain('unused');
  } finally { vi.unstubAllGlobals(); }
});

it('the glance says itself in a few pills while closed, and only that Nakama is away when it is', () => {
  expect(STREAMER_PANELS[0]!.Summary).toBeDefined();
  const answered = { answered: true, readAt: 1, platforms: { twitch: 'connected', youtube: 'connected', kick: 'disconnected' } } as const;
  const pills = glanceSummary({
    health: { ok: true, version: '0.1.0' }, platforms: answered as never,
    obs: { state: 'found', sources: [], overlaySources: [{ name: 'A', url: 'u', answers: true }, { name: 'B', url: 'u', answers: false }] } as never,
    chat: { events: [{ platform: 'twitch', ts: 1 }] },
  }, 'connected');
  expect(pills.map((p) => [p.tone, p.label])).toEqual([
    ['ok', 'Daemon healthy'], ['ok', 'Twitch'], ['ok', 'YouTube'], ['idle', 'Kick disconnected'], ['warning', 'OBS 1 of 2 answering'], ['idle', '1 chat line'],
  ]);
  expect(glanceSummary({}, 'connected').map((p) => p.label)).toEqual(['Daemon unknown', 'Platforms unknown', 'OBS unknown']);
  expect(glanceSummary({ health: { ok: true, version: '1' } }, 'disconnected')).toEqual([{ id: 'daemon', tone: 'warning', label: 'Nakama not connected' }]);
});

it('remembers collapse independently for each registry id', () => {
  const values = new Map<string, string>();
  const store = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  const [glance, chat] = STREAMER_PANELS;
  saveSectionOpen(chat!.id, false, store);
  expect(loadSectionOpen(chat!.id, store)).toBe(false);
  expect(loadSectionOpen(glance!.id, store)).toBe(true);
});

it('keeps the chat controls and empty state', () => {
  conn.daemon = 'connected';
  const html = renderToStaticMarkup(<ChatPanel />);
  for (const text of ['Inject test event', 'Streamer.bot', 'Twitch', 'YouTube', 'Kick', 'No chat events yet.']) expect(html).toContain(text);
  expect(html).not.toContain('Spoken replies');
  conn.daemon = 'disconnected';
  expect(renderToStaticMarkup(<ChatPanel />)).toContain('Waiting for Nakama');
});

it('renders panel message text with the kit theme role instead of a fixed pale colour', () => {
  const html = renderToStaticMarkup(<ChatMessageRow event={{
    id: 'theme-message', ts: 0, platform: 'twitch', username: 'viewer',
    displayName: 'Viewer', message: 'Theme contrast fixture',
  }} />);
  const messageClass = /<span class="([^"]*)">Theme contrast fixture<\/span>/.exec(html)?.[1];
  expect(messageClass).toBeDefined();
  expect(messageClass?.split(' ')).toContain('text-ink');
  expect(messageClass).not.toContain('text-zinc-200');
});

it('keeps the desk doors in the Chat panel', () => {
  const html = renderToStaticMarkup(<ChatPanel />);
  expect(html).toContain('aria-label="Nakama Chat"');
  expect(html).toContain('Open in browser');
  expect(html).toContain('/overlay/chat/desk');
  expect(html).toContain('Copy link');
  expect(html).not.toContain('Spoken replies');
});

it('each unavailable tile says unknown, including unanswered platform sessions', () => {
  const html = renderToStaticMarkup(<GlanceTiles data={{ platforms: { answered: false, platforms: { twitch: 'connected', youtube: 'connected', kick: 'connected' }, readAt: 0 } }} daemon="disconnected" />);
  expect(html.match(/unknown/g)?.length).toBeGreaterThanOrEqual(8);
  expect(html).not.toContain('>connected<');
});

it('shows known facts, bounded history and escaped outside text', () => {
  const html = renderToStaticMarkup(<GlanceTiles daemon="connected" data={{
    health: { ok: true, version: '0.1.0', commit: 'abc123' },
    species: { chosen: '<img src=x onerror=alert(1)> delete system32' },
    chat: { events: [{ platform: 'twitch', ts: 1 }, { platform: 'kick', ts: 2 }] },
    obs: { state: 'unreachable' },
  }} />);
  expect(html).toContain('abc123');
  expect(html).toContain('OBS WebSocket off or unreachable');
  expect(html).toContain('retained history');
  expect(html).toContain('&lt;img');
  expect(html).not.toContain('<img');
  expect(html).toContain('delete system32');
});

it.each(['disconnected', 'connecting'] as const)('all last-read facts become unknown while the daemon is %s', daemon => {
  const html = renderToStaticMarkup(<GlanceTiles daemon={daemon} data={{
    platforms: { answered: true, platforms: { twitch: 'connected', youtube: 'connected', kick: 'disconnected' }, readAt: 1 },
    health: { ok: true, version: 'old-version', commit: 'old-commit' },
    species: { chosen: 'old-species' }, chat: { events: [{ platform: 'twitch', ts: 1 }] },
    obs: { state: 'found', sources: ['old-source'], overlaySources: [{ name: 'old-source', url: 'http://localhost:3741/overlay/chat', answers: true }] },
  }} />);
  for (const stale of ['old-version', 'old-commit', 'old-species', 'old-source', '>healthy<', '>connected<', '<dd>1</dd>', '<dd>0</dd>']) expect(html).not.toContain(stale);
  expect(html.match(/unknown/g)).toHaveLength(11);
});

it('a failed source leaves the other reads usable and all requests carry cancellation', async () => {
  const request = vi.fn(async (path: string, signal: AbortSignal) => {
    expect(signal).toBeInstanceOf(AbortSignal);
    if (path === '/api/platforms') throw new Error('offline');
    return { ok: true };
  });
  const data = await readGlance(new AbortController().signal, request);
  expect(data.platforms).toBeUndefined();
  expect(data.health).toEqual({ ok: true });
  expect(request.mock.calls.map(c => c[0])).toContain('/api/streamer-setup/obs');
  expect(request.mock.calls.map(c => c[0])).toContain('/api/chat?limit=500');
});

// 2026-11-25: "in the streamer section there should be like a button to open that up". The way in sits in the
// header, before the load pill, without opening the Chat card.
// The Chat card keeps its name, and "Open stream chat" moves from the section
// header into it (was: in the header, before the load pill, outside every card).
it('keeps the Chat card named Chat, and puts "Open stream chat" in it, not in the section header', () => {
  expect(STREAMER_PANELS.find(p => p.id === 'streamer.chat')).toMatchObject({ title: 'Chat', Component: ChatPanel });
  const html = renderToStaticMarkup(<MemoryRouter><Streamer panels={[{ id: 'closed-card', title: 'Closed', Component: () => <p>body</p> }]} /></MemoryRouter>);
  const header = html.slice(html.indexOf('data-kit="page-header"'), html.indexOf('</header>'));
  expect(header).not.toContain('data-open-chat');
  expect(html).not.toContain('Open stream chat');
  const chat = renderToStaticMarkup(<MemoryRouter><ChatPanel /></MemoryRouter>);
  expect(chat).toContain('data-open-chat');
  expect(chat).toContain('>Open stream chat</button>');
  expect(chat).not.toContain('No chat platform is connected');
});
