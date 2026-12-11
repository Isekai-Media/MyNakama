import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import { WebSocket } from 'ws';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { EventBus } from '../core/eventBus.js';
import { defaultSettings } from '../settings/defaults.js';
import { wsRoutes, type WsDeps } from './ws.js';

it('the actual OBS connection has no opt-in; only an explicit desk subscription receives moderation targets', async () => {
  const overlay = readFileSync(new URL('../../../ui/src/pages/ChatOverlay.tsx', import.meta.url), 'utf8');
  const hook = readFileSync(new URL('../../../ui/src/hooks/useDaemonWs.ts', import.meta.url), 'utf8');
  // The OBS page opts into its own chat events only (`/ws?only=`), never
  // into the desk's `moderation=1`; the shared hook builds only `/ws` or `/ws?only=` and never names moderation.
  expect(overlay.split('useDaemonWs(')).toHaveLength(2);
  expect(overlay).toContain('useDaemonWs(CHAT_OVERLAY_EVENTS)');
  expect(overlay).not.toContain('moderation');
  // The socket opens on the path the hook built and nothing else: at once (`daemonWsUrl(path)`), or in the window that
  // holds the panel proof with a one-use ticket added (`fullFeedUrl(path)`), which adds
  // only `ticket=` and never names moderation either.
  const lib = readFileSync(new URL('../../../ui/src/lib/daemon.ts', import.meta.url), 'utf8');
  expect(hook).toContain('openSocket(daemonWsUrl(path), path, attempt)');
  expect(hook).toContain('fullFeedUrl(path).then(url =>');
  expect(hook.match(/new WebSocket\(/g)).toHaveLength(1);
  expect(lib).toContain("url.searchParams.set('ticket', ticket)");
  expect(lib).not.toContain('moderation');
  expect(hook).toContain("return '/ws';");
  expect(hook).toContain("'/ws?only='");
  expect(hook).not.toContain('moderation');
  const listed = /CHAT_OVERLAY_EVENTS\s*=\s*\[([^\]]*)\]/.exec(overlay)?.[1] ?? '';
  const events = [...listed.matchAll(/'([^']+)'/g)].map(m => m[1]!).sort();
  expect(events.length).toBeGreaterThan(0);
  // The page's real path, as the hook builds it for the page alone.
  const path = '/ws?only=' + events.join(',');
  const bus = new EventBus();
  const app = Fastify();
  await app.register(websocket);
  await wsRoutes(app, { bus, settings: { get: defaultSettings }, manager: { snapshot: () => ({}) }, sbConnected: () => false, sbState: () => 'disconnected' } as unknown as WsDeps, 'test');
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  const sockets: WebSocket[] = [];
  try {
    const messages: string[][] = [];
    // 0: the OBS page's own path; 1: the plain shared socket with no opt-in; 2: the desk's explicit subscription; 3: an explicit no.
    for (const suffix of [path, '/ws', '/ws?moderation=1', '/ws?moderation=0']) {
      const ws = new WebSocket(address.replace('http:', 'ws:') + suffix);
      sockets.push(ws);
      const received: string[] = [];
      messages.push(received);
      await new Promise<void>((resolve, reject) => {
        ws.on('error', reject);
        ws.on('message', data => { received.push(data.toString()); if (JSON.parse(data.toString()).type === 'hello') resolve(); });
      });
    }
    const barrier = Promise.all(sockets.map(ws => new Promise<void>(resolve => ws.on('message', data => {
      // `chat.message` is the barrier: every socket, the page's narrowed one included, hears it last.
      if (JSON.parse(data.toString()).type === 'chat.message') resolve();
    }))));
    bus.publish({ type: 'moderation.action', entry: { at: 1, actor: 'shell-signed', action: 'ban', platform: 'twitch', targetId: 'private-id-fixture', targetName: 'private-name-fixture', outcome: 'executed', result: 'queued' } });
    bus.publish({ type: 'sb.connection', state: 'disconnected' });
    bus.publish({ type: 'chat.message', chat: { id: 'barrier', ts: 1, platform: 'twitch', username: 'v', displayName: 'V', message: 'barrier' } });
    await barrier;
    for (const index of [0, 1, 3]) {
      expect(messages[index]!.join('\n')).not.toContain('private-id-fixture');
      expect(messages[index]!.join('\n')).not.toContain('private-name-fixture');
      expect(messages[index]!.join('\n')).not.toContain('moderation.action');
    }
    expect(messages[0]!.map(text => JSON.parse(text).type)).toEqual(['hello', 'chat.message']);
    expect(messages[2]!.map(text => JSON.parse(text).type)).toEqual(['hello', 'moderation.action', 'sb.connection', 'chat.message']);
  } finally { sockets.forEach(ws => ws.terminate()); await app.close(); }
}, 10000);

it('a panel that connects mid-session gets each warm-up in its hello, and every later change as an event', async () => {
  const bus = new EventBus();
  const app = Fastify();
  await app.register(websocket);
  const warmups = [{ personaId: 'tovar', status: 'failed', detail: 'The warm-up did not finish.' }];
  await wsRoutes(app, { bus, settings: { get: defaultSettings }, manager: { snapshot: () => [] }, warmups: () => warmups, sbConnected: () => false, sbState: () => 'disconnected' } as unknown as WsDeps, 'test');
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  const ws = new WebSocket(address.replace('http:', 'ws:') + '/ws');
  try {
    const received: Array<Record<string, unknown>> = [];
    await new Promise<void>((resolve, reject) => {
      ws.on('error', reject);
      ws.on('message', data => { received.push(JSON.parse(data.toString())); if (received.length === 1) resolve(); });
    });
    expect(received[0]).toMatchObject({ type: 'hello', warmups });
    const next = new Promise<void>(resolve => ws.on('message', () => resolve()));
    bus.publish({ type: 'persona.warmup', personaId: 'tovar', status: 'ready' });
    await next;
    expect(received[1]).toEqual({ type: 'persona.warmup', personaId: 'tovar', status: 'ready' });
  } finally { ws.close(); await app.close(); }
});
