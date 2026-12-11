import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import { WebSocket } from 'ws';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { EventBus } from '../core/eventBus.js';
import { defaultSettings } from '../settings/defaults.js';
import { wsRoutes, type WsDeps } from './ws.js';

it.each(['', '&moderation=1'])('the actual stage feed receives only a minimal hello and scene events on a real socket (%s)', async extraQuery => {
  const stage = readFileSync(new URL('../../../ui/src/avatar/stage/host/stageHost.ts', import.meta.url), 'utf8');
  const feed = readFileSync(new URL('../../../ui/src/api/obsScenes.ts', import.meta.url), 'utf8');
  expect(stage).toContain('watchObsScenes(');
  const path = /daemonWsUrl\('([^']+)'\)/.exec(feed)?.[1];
  expect(path).toBe('/ws?only=obs.scene');
  const bus = new EventBus(), app = Fastify();
  await app.register(websocket);
  await wsRoutes(app, { bus, settings: { get: defaultSettings }, manager: { snapshot: () => ({ privatePersona: true }) }, sbConnected: () => false, sbState: () => 'disconnected' } as unknown as WsDeps, 'test');
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  const socket = new WebSocket(address.replace('http:', 'ws:') + path + extraQuery);
  const messages: any[] = [];
  try {
    await new Promise<void>((resolve, reject) => {
      socket.on('error', reject);
      socket.on('message', data => { const event = JSON.parse(String(data)); messages.push(event); if (event.type === 'hello') resolve(); });
    });
    const barrier = new Promise<void>(resolve => socket.on('message', data => { if (JSON.parse(String(data)).type === 'obs.scene') resolve(); }));
    const visibility = { session: 'private-session', revision: 1, marks: [], events: [] };
    bus.publish({ type: 'chat.hidden', ids: ['private-chat-line'], visibility });
    bus.publish({ type: 'chat.restored', chats: [{ id: 'private-restored', ts: 1, platform: 'twitch', username: 'fixture', displayName: 'Fixture', message: 'private-restored-line' }], visibility });
    bus.publish({ type: 'chat.message', chat: { id: 'private-chat', ts: 1, platform: 'twitch', username: 'fixture', displayName: 'Fixture', message: 'private-chat-line' } });
    bus.publish({ type: 'reply.draft', personaId: 'private-persona', chatId: 'private-chat', text: 'private-reply', ts: 1 });
    bus.publish({ type: 'persona.state', personaId: 'private-persona', state: 'running' });
    bus.publish({ type: 'sb.connection', state: 'connected' });
    bus.publish({ type: 'moderation.action', entry: { at: 1, actor: 'shell-signed', action: 'ban', platform: 'twitch', targetId: 'private-target', targetName: 'private-name', outcome: 'executed', result: 'queued' } });
    bus.publish({ type: 'obs.scene', snapshot: { revision: 1, state: 'connected', scene: 'BRB', scenes: ['BRB'], behaviour: 'idle-away', mapping: {} } as never });
    await barrier;
    expect(messages[0]).toEqual({ type: 'hello' });
    expect(messages.map(m => m.type)).toEqual(['hello', 'obs.scene']);
    expect(JSON.stringify(messages)).not.toContain('private-');
  } finally { socket.terminate(); await app.close(); }
}, 10000);
