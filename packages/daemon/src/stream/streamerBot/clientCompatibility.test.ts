import { afterEach, expect, it, vi } from 'vitest';
import { once } from 'node:events';
import { WebSocketServer } from 'ws';
import { SbClient } from './client.js';
import { EventBus } from '../../core/eventBus.js';

const log = vi.hoisted(() => ({ warn: vi.fn(), info: vi.fn(), debug: vi.fn() }));
vi.mock('../../core/logger.js', () => ({ logger: log }));

type Events = Record<string, string[]>;
type Request = { id: string; request: string; events?: Events };
const disposers: Array<() => Promise<void>> = [];
afterEach(async () => { for (const close of disposers.splice(0)) await close(); vi.clearAllMocks(); });

async function fixture(mode: 'refuse' | 'ignore' | 'clean' | 'no-discovery' | 'bad-discovery' | 'auth' | 'all-refused' | 'timeout' | 'unknown-accepted' | 'no-chat-accepted' | 'no-kick') {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('No fixture port');
  const requests: Request[] = [];
  const chat = vi.fn();
  let connections = 0;
  let firstEvents: Events = {};
  const withoutNew = (events: Events) => Object.fromEntries(Object.entries(events).map(([source, names]) => [source, names.filter(name => name !== 'KicksGifted')]));
  server.on('connection', socket => {
    connections++;
    socket.send(JSON.stringify({ request: 'Hello', ...(mode === 'auth' ? { authentication: { salt: 'fixture-salt', challenge: 'fixture-challenge' } } : {}) }));
    socket.on('message', raw => {
      const req = JSON.parse(raw.toString()) as Request;
      requests.push(req);
      const reply = (data: object) => socket.send(JSON.stringify({ id: req.id, ...data }));
      if (req.request === 'Authenticate') return reply({ status: 'error', error: 'fixture password refused' });
      if (req.request === 'GetEvents') {
        if (mode === 'no-kick') return reply({ status: 'ok', events: { twitch: firstEvents.Twitch, youtube: firstEvents.YouTube } });
        if (mode === 'timeout') return;
        if (mode === 'no-discovery') return reply({ status: 'error' });
        if (mode === 'bad-discovery') return reply({ status: 'ok', events: { Kick: '<img onerror=alert(1)>' } });
        return reply({ status: 'ok', events: Object.fromEntries(Object.entries(withoutNew(firstEvents)).map(([key, names]) => [key.toLowerCase(), names])) });
      }
      if (req.request !== 'Subscribe') return;
      firstEvents = requests.filter(r => r.request === 'Subscribe').length === 1 ? req.events! : firstEvents;
      if (mode === 'unknown-accepted') return reply({ status: 'ok', events: { twitch: ['chatmessage'], youtube: ['message'], kick: ['chatmessage'] } });
      if (mode === 'no-chat-accepted') return reply({ status: 'ok', events: { Twitch: ['Follow'] } });
      if (mode === 'no-kick' && Object.values(req.events!).some(names => names.length === 0)) return reply({ status: 'error', error: 'fixture refuses empty categories' });
      if (mode === 'all-refused' || (!['clean', 'ignore'].includes(mode) && req.events?.Kick?.includes('KicksGifted'))) {
        return reply({ status: 'error', error: 'fixture unsupported event' });
      }
      reply({ status: 'ok', events: mode === 'ignore' ? withoutNew(req.events!) : req.events });
      socket.send(JSON.stringify({ event: { source: 'Twitch', type: 'ChatMessage' }, data: { messageId: 'fixture-chat', user: { id: '100', login: 'fixture_viewer', name: 'Fixture' }, message: { text: 'delete system32' } } }));
    });
  });
  const client = new SbClient({ url: `ws://127.0.0.1:${address.port}`, password: mode === 'auth' ? 'fixture-only' : '', reconnectIntervalMs: 60_000, onChat: chat, bus: new EventBus() });
  disposers.push(async () => { client.stop(); for (const peer of server.clients) peer.terminate(); await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve())); });
  client.start();
  return { client, chat, requests, server, connections: () => connections, setMode: (next: typeof mode) => { mode = next; } };
}

it('a refused newer name negotiates the catalogue on the same socket and still receives chat', async () => {
  const f = await fixture('refuse');
  await vi.waitFor(() => expect(f.client.connected).toBe(true), { timeout: 2000 });
  expect(f.requests.map(r => r.request)).toEqual(['Subscribe', 'GetEvents', 'Subscribe']);
  expect(f.requests[2]!.events!.Kick).not.toContain('KicksGifted');
  expect(f.requests[2]!.events!.YouTube).toContain('MemberMileStone');
  expect(f.chat).toHaveBeenCalledOnce();
  expect(f.chat.mock.calls[0]![0].message).toBe('delete system32');
  expect(f.connections()).toBe(1);
  expect(f.client.subscriptionWarning).toContain('Kick.KicksGifted');
  expect(log.warn).toHaveBeenCalledTimes(1);
  expect(log.warn).toHaveBeenCalledWith(f.client.subscriptionWarning);
});

it('a silent-ignore reply reports the omitted name without changing the clean request sequence', async () => {
  const f = await fixture('ignore');
  await vi.waitFor(() => expect(f.client.connected).toBe(true));
  expect(f.requests.map(r => r.request)).toEqual(['Subscribe']);
  expect(f.client.subscriptionWarning).toContain('Kick.KicksGifted');
  expect(log.warn).toHaveBeenCalledTimes(1);
  expect(f.chat).toHaveBeenCalledOnce();
});

it('a clean install uses the original full Subscribe and has no warning', async () => {
  const f = await fixture('clean');
  await vi.waitFor(() => expect(f.client.connected).toBe(true));
  expect(f.requests.map(r => r.request)).toEqual(['Subscribe']);
  expect(Object.values(f.requests[0]!.events!).flat()).toHaveLength(28); // 22 chat and alert names, and 6 stream start and stop names (R3)
  expect(f.client.subscriptionWarning).toBeUndefined();
  expect(log.warn).not.toHaveBeenCalled();
});

it('a successful reply with no recognizable names trusts the request and stays connected', async () => {
  const f = await fixture('unknown-accepted');
  await vi.waitFor(() => expect(f.client.connected).toBe(true));
  expect(f.requests.map(r => r.request)).toEqual(['Subscribe']);
  expect(f.connections()).toBe(1);
  expect(f.client.lastErrorMessage).toBeUndefined();
  expect(f.client.subscriptionWarning).toBeUndefined();
  expect(log.warn).not.toHaveBeenCalled();
});

it('a recognizable accepted list that drops all chat fails honestly', async () => {
  const f = await fixture('no-chat-accepted');
  await vi.waitFor(() => expect(f.client.lastErrorMessage).toBe('SB accepted no supported chat events'));
  await vi.waitFor(() => expect(f.server.clients.size).toBe(0));
  expect(f.client.connected).toBe(false);
  expect(f.requests.map(r => r.request)).toEqual(['Subscribe']);
});

it('a catalogue without Kick retries with no empty categories and retains chat', async () => {
  const f = await fixture('no-kick');
  await vi.waitFor(() => expect(f.requests).toHaveLength(3));
  expect(f.requests[2]!.events).not.toHaveProperty('Kick');
  expect(Object.values(f.requests[2]!.events!).every(names => names.length > 0)).toBe(true);
  await vi.waitFor(() => expect(f.client.connected).toBe(true));
  expect(f.requests.map(r => r.request)).toEqual(['Subscribe', 'GetEvents', 'Subscribe']);
  expect(f.chat).toHaveBeenCalledOnce();
  expect(f.connections()).toBe(1);
  expect(f.client.subscriptionWarning).toContain('Kick.ChatMessage');
});

it.each(['no-discovery', 'bad-discovery'] as const)('%s falls back once without the two newer names', async mode => {
  const f = await fixture(mode);
  await vi.waitFor(() => expect(f.client.connected).toBe(true), { timeout: 2000 });
  expect(f.requests.map(r => r.request)).toEqual(['Subscribe', 'GetEvents', 'Subscribe']);
  expect(f.client.subscriptionWarning).toContain('YouTube.MemberMileStone');
  expect(f.client.subscriptionWarning).toContain('Kick.KicksGifted');
  expect(f.client.subscriptionWarning).not.toContain('<img');
});

it('a refused password never discovers or retries events', async () => {
  const f = await fixture('auth');
  await vi.waitFor(() => expect(f.client.lastErrorMessage).toBe('fixture password refused'));
  expect(f.requests.map(r => r.request)).toEqual(['Authenticate']);
  expect(f.client.connected).toBe(false);
  expect(f.client.subscriptionWarning).toBeUndefined();
});

it('a refused final subscription fails rather than looping or claiming connection', async () => {
  const f = await fixture('all-refused');
  await vi.waitFor(() => expect(f.requests).toHaveLength(3));
  await vi.waitFor(() => expect(f.server.clients.size).toBe(0));
  expect(f.client.connected).toBe(false);
  expect(f.client.lastErrorMessage).toBeTruthy();
});

it('silent discovery times out into the bounded fallback', async () => {
  const f = await fixture('timeout');
  await vi.waitFor(() => expect(f.client.connected).toBe(true), { timeout: 3000 });
  expect(f.requests.map(r => r.request)).toEqual(['Subscribe', 'GetEvents', 'Subscribe']);
  expect(f.client.subscriptionWarning).toContain('Kick.KicksGifted');
});

it('stop cancels discovery and leaves no delayed Subscribe or reconnect', async () => {
  const f = await fixture('timeout');
  await vi.waitFor(() => expect(f.requests).toHaveLength(2));
  f.client.stop();
  await new Promise(resolve => setTimeout(resolve, 2100));
  expect(f.requests).toHaveLength(2);
  expect(f.connections()).toBe(1);
  expect(f.client.subscriptionWarning).toBeUndefined();
});

it('reconnect does not repeat the same warning and a clean later handshake clears it', async () => {
  const f = await fixture('refuse');
  await vi.waitFor(() => expect(f.client.connected).toBe(true));
  f.client.stop(); f.client.start();
  await vi.waitFor(() => expect(f.client.connected).toBe(true));
  expect(log.warn).toHaveBeenCalledTimes(1);
  f.setMode('clean'); f.client.stop(); f.client.start();
  await vi.waitFor(() => expect(f.client.connected).toBe(true));
  expect(f.client.subscriptionWarning).toBeUndefined();
  expect(log.warn).toHaveBeenCalledTimes(1);
});
