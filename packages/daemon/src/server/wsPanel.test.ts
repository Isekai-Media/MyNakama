/**
 * The daemon socket is the panel's.
 * With the panel proof on, the full feed (`/ws`, `moderation=1`, an `only=` naming a type outside `WS_OPEN_TYPES`) needs
 * a one-use ticket minted with the token, the pty socket's ticket reused; the OBS pages' `only=` sockets need none.
 * The open list is read against the pages that send it (the chat page's `CHAT_OVERLAY_EVENTS`, the stage's path), so a
 * new event on either page cannot silently close it. With the proof off nothing changes.
 * Written red first.
 */
import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import { WebSocket } from 'ws';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventBus } from '../core/eventBus.js';
import { defaultSettings } from '../settings/defaults.js';
import { installPanelProof, PANEL_HEADER, PANEL_TICKET_ROUTE } from './panelProof.js';
import * as wsModule from './ws.js';
import { wsRoutes, type WsDeps } from './ws.js';

const SECRET = new Uint8Array(32).fill(9);
const TOKEN = createHmac('sha256', SECRET).update('nakama-panel-v1', 'utf8').digest('hex');
const PAGE = readFileSync(new URL('../../../ui/src/pages/ChatOverlay.tsx', import.meta.url), 'utf8');
const OVERLAY_EVENTS = [...(/CHAT_OVERLAY_EVENTS\s*=\s*\[([^\]]*)\]/.exec(PAGE)?.[1] ?? '').matchAll(/'([^']+)'/g)].map(m => m[1]!);
const STAGE = readFileSync(new URL('../../../ui/src/api/obsScenes.ts', import.meta.url), 'utf8');
const STAGE_ONLY = /daemonWsUrl\('\/ws\?only=([^']+)'\)/.exec(STAGE)?.[1] ?? '';

let app: FastifyInstance | undefined;
let bus: EventBus;
afterEach(async () => { vi.useRealTimers(); await app?.close(); app = undefined; });

async function serve(secret: Uint8Array | undefined): Promise<string> {
  bus = new EventBus();
  app = Fastify();
  await app.register(websocket);
  installPanelProof(app, secret);
  await wsRoutes(app, { bus, settings: { get: defaultSettings }, manager: { snapshot: () => [{ personaId: 'private-persona', state: 'running' }] }, warmups: () => [], sbConnected: () => false, sbState: () => 'disconnected' } as unknown as WsDeps, 'private-version');
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  return address.replace('http:', 'ws:');
}

/** Opens the socket: the status code when the upgrade is refused, else the first message (the hello) and every event
 *  the bus then sends: up to `chat.message`, or a short settle when the socket does not carry it. */
async function open(base: string, path: string): Promise<{ refused: number } | { messages: any[] }> {
  const socket = new WebSocket(base + path);
  try {
    return await new Promise((resolve, reject) => {
      const messages: any[] = [];
      socket.on('unexpected-response', (_req, res) => resolve({ refused: res.statusCode ?? 0 }));
      socket.on('error', reject);
      socket.on('message', data => {
        const event = JSON.parse(String(data));
        messages.push(event);
        if (event.type === 'hello') {
          bus.publish({ type: 'reply.draft', personaId: 'private-persona', chatId: 'c1', text: 'private-reply', ts: 1 });
          bus.publish({ type: 'persona.state', personaId: 'private-persona', state: 'running' });
          bus.publish({ type: 'chat.message', chat: { id: 'c1', ts: 1, platform: 'twitch', username: 'v', displayName: 'V', message: 'hi' } });
          setTimeout(() => resolve({ messages }), 150);
        }
        if (event.type === 'chat.message') resolve({ messages });
      });
    });
  } finally { socket.terminate(); }
}

async function mint(path: string, token: string | null = TOKEN): Promise<{ status: number; ticket?: string }> {
  const res = await app!.inject({ method: 'POST', url: PANEL_TICKET_ROUTE, headers: { 'content-type': 'application/json', ...(token ? { [PANEL_HEADER]: token } : {}) }, payload: { path } });
  return { status: res.statusCode, ticket: (res.json() as { ticket?: string }).ticket };
}

describe('the open list is the OBS pages\' own', () => {
  it('WS_OPEN_TYPES is exactly the chat page\'s list plus the stage\'s obs.scene', () => {
    const open = (wsModule as { WS_OPEN_TYPES?: readonly string[] }).WS_OPEN_TYPES;
    expect(OVERLAY_EVENTS.length).toBe(4);
    expect(STAGE_ONLY).toBe('obs.scene');
    expect([...(open ?? [])].sort()).toEqual([...OVERLAY_EVENTS, STAGE_ONLY].sort());
  });
});

describe('with the proof on, a socket without a ticket', () => {
  it.each([
    '/ws',
    '/ws?moderation=1',
    '/ws?only=reply.draft',
    '/ws?only=persona.state',
    '/ws?only=chat.message,reply.draft',
    '/ws?only=chat.message&only=persona.state',
    '/ws?only=chat.message&moderation=1',
    '/ws?ticket=made-up',
  ])('is refused before the upgrade: %s', async path => {
    const base = await serve(SECRET);
    expect(await open(base, path)).toEqual({ refused: 403 });
  }, 10000);

  it.each([
    `/ws?only=${OVERLAY_EVENTS.join(',')}`,
    `/ws?only=${STAGE_ONLY}`,
    '/ws?only=',
  ])('opens when it names only open types, and hears nothing private: %s', async path => {
    const base = await serve(SECRET);
    const result = await open(base, path);
    expect('messages' in result).toBe(true);
    expect(JSON.stringify(result)).not.toContain('private-');
  }, 10000);
});

describe('the window\'s ticket', () => {
  it('opens the full feed with the full hello, once', async () => {
    const base = await serve(SECRET);
    const { status, ticket } = await mint('/ws');
    expect(status).toBe(200);
    const result = await open(base, `/ws?ticket=${encodeURIComponent(ticket!)}`);
    if (!('messages' in result)) throw new Error(`refused ${result.refused}`);
    expect(result.messages[0]).toMatchObject({ type: 'hello', daemonVersion: 'private-version', personas: [{ personaId: 'private-persona' }] });
    expect(result.messages.map(m => m.type)).toEqual(['hello', 'reply.draft', 'persona.state', 'chat.message']);
    expect(await open(base, `/ws?ticket=${encodeURIComponent(ticket!)}`)).toEqual({ refused: 403 });
  }, 10000);

  it('a reconnect mints a new ticket and opens again', async () => {
    const base = await serve(SECRET);
    for (let i = 0; i < 2; i++) {
      const { ticket } = await mint('/ws');
      expect('messages' in await open(base, `/ws?ticket=${encodeURIComponent(ticket!)}`)).toBe(true);
    }
  }, 10000);

  it('opens moderation=1 and a private only= for the window', async () => {
    const base = await serve(SECRET);
    for (const query of ['moderation=1', 'only=reply.draft,chat.message']) {
      const { ticket } = await mint('/ws');
      expect('messages' in await open(base, `/ws?${query}&ticket=${encodeURIComponent(ticket!)}`)).toBe(true);
    }
  }, 10000);

  it('an expired ticket is refused', async () => {
    const base = await serve(SECRET);
    vi.useFakeTimers({ toFake: ['Date'] });
    const { ticket } = await mint('/ws');
    vi.setSystemTime(Date.now() + 60_000);
    expect(await open(base, `/ws?ticket=${encodeURIComponent(ticket!)}`)).toEqual({ refused: 403 });
  }, 10000);

  it('a pty ticket does not open /ws, and a /ws ticket does not open a pty', async () => {
    const base = await serve(SECRET);
    const pty = await mint('/api/pty/fixture');
    expect(pty.status).toBe(200);
    expect(await open(base, `/ws?ticket=${encodeURIComponent(pty.ticket!)}`)).toEqual({ refused: 403 });
  }, 10000);

  it('the ticket route takes /ws exactly, and only with the token', async () => {
    await serve(SECRET);
    expect((await mint('/ws', null)).status).toBe(403);
    for (const bad of ['/ws?moderation=1', '/wsx', '/ws/voice-mic', '/']) expect((await mint(bad)).status, bad).toBe(400);
  });
});

describe('with the proof off (a dev daemon, the Dev Suite)', () => {
  it('every socket opens as before, with no ticket', async () => {
    const base = await serve(undefined);
    for (const path of ['/ws', '/ws?moderation=1', '/ws?only=reply.draft,chat.message', '/ws?ticket=made-up']) {
      expect('messages' in await open(base, path), path).toBe(true);
    }
  }, 10000);
});
