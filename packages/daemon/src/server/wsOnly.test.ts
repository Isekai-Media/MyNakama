/**
 * `/ws?only=<types>`: a page that names the events it renders hears those and nothing else. The OBS chat page is the
 * first caller; its list is read from the page itself, as
 * `wsObsScenes.test.ts` reads the stage feed's path, so the list the page sends is the list proven here.
 */
import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import { WebSocket } from 'ws';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EventBus } from '../core/eventBus.js';
import { defaultSettings } from '../settings/defaults.js';
import { normalizeChatOverlay } from '../settings/chatOverlay.js';
import { wsRoutes, type WsDeps } from './ws.js';

const PAGE = readFileSync(new URL('../../../ui/src/pages/ChatOverlay.tsx', import.meta.url), 'utf8');
/** The chat page's own list, `CHAT_OVERLAY_EVENTS = [...]`. */
const OVERLAY_EVENTS = [...(/CHAT_OVERLAY_EVENTS\s*=\s*\[([^\]]*)\]/.exec(PAGE)?.[1] ?? '').matchAll(/'([^']+)'/g)].map(m => m[1]!);

const visibility = { session: 's', revision: 1, marks: [], events: [] };
const chatLine = (id: string) => ({ id, ts: 1, platform: 'twitch' as const, username: 'viewer', displayName: 'Viewer', message: `line ${id}` });

async function listen(query: string, publish: (bus: EventBus) => void, lastType: string): Promise<any[]> {
  const bus = new EventBus(), app = Fastify();
  await app.register(websocket);
  await wsRoutes(app, { bus, settings: { get: defaultSettings }, manager: { snapshot: () => [{ personaId: 'private-persona', state: 'running' }] }, warmups: () => [{ personaId: 'private-warm' }], sbConnected: () => false, sbState: () => 'disconnected' } as unknown as WsDeps, 'private-version');
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  const socket = new WebSocket(address.replace('http:', 'ws:') + '/ws' + query);
  const messages: any[] = [];
  try {
    await new Promise<void>((resolve, reject) => {
      socket.on('error', reject);
      socket.on('message', data => { const event = JSON.parse(String(data)); messages.push(event); if (event.type === 'hello') resolve(); });
    });
    const barrier = new Promise<void>(resolve => socket.on('message', data => { if (JSON.parse(String(data)).type === lastType) resolve(); }));
    publish(bus);
    await barrier;
    return messages;
  } finally { socket.terminate(); await app.close(); }
}

/** Everything the bus carries that a chat picture must never hear, then the chat events, the last one a barrier. */
function publishAll(bus: EventBus): void {
  bus.publish({ type: 'reply.draft', personaId: 'private-persona', chatId: 'c1', text: 'private-reply', ts: 1 });
  bus.publish({ type: 'reply.working', personaId: 'private-persona', chatId: 'c1', ts: 1 } as never);
  bus.publish({ type: 'persona.state', personaId: 'private-persona', state: 'running' });
  bus.publish({ type: 'sb.connection', state: 'connected' });
  bus.publish({ type: 'moderation.action', entry: { at: 1, actor: 'shell-signed', action: 'ban', platform: 'twitch', targetId: 'private-target', targetName: 'private-name', outcome: 'executed', result: 'queued' } });
  bus.publish({ type: 'obs.scene', snapshot: { revision: 1, state: 'connected', scene: 'private-scene', scenes: ['private-scene'], behaviour: 'idle-away', mapping: {} } as never });
  bus.publish({ type: 'chat.overlay.settings', settings: normalizeChatOverlay(defaultSettings().chatOverlay) });
  bus.publish({ type: 'chat.hidden', ids: ['c0'], visibility });
  bus.publish({ type: 'chat.restored', chats: [chatLine('c0')], visibility });
  bus.publish({ type: 'chat.message', chat: chatLine('c1') });
}

describe('/ws?only= — a page hears only the events it names', () => {
  it('the chat page names exactly the chat events it renders', () => {
    expect([...OVERLAY_EVENTS].sort()).toEqual(['chat.hidden', 'chat.message', 'chat.overlay.settings', 'chat.restored']);
  });

  it.each(['', '&moderation=1'])('the chat page\'s socket never receives a reply draft, persona state or any other bus event (%s)', async extra => {
    const messages = await listen(`?only=${OVERLAY_EVENTS.join(',')}${extra}`, publishAll, 'chat.message');
    expect(messages.map(m => m.type)).toEqual(['hello', 'chat.overlay.settings', 'chat.hidden', 'chat.restored', 'chat.message']);
    // The hello carries the saved look the page draws with, and no persona snapshot, warm-up, version or connector state.
    expect(Object.keys(messages[0]).sort()).toEqual(['chatOverlay', 'type']);
    expect(JSON.stringify(messages)).not.toContain('private-');
  }, 10000);

  it('a list without the settings event gets a bare hello', async () => {
    const messages = await listen('?only=chat.message', publishAll, 'chat.message');
    expect(messages).toEqual([{ type: 'hello' }, { type: 'chat.message', chat: chatLine('c1') }]);
  }, 10000);

  it('the app\'s own windows keep the full bus on the plain /ws', async () => {
    const messages = await listen('', publishAll, 'chat.message');
    expect(messages[0]).toMatchObject({ type: 'hello', daemonVersion: 'private-version', personas: [{ personaId: 'private-persona' }] });
    expect(messages.map(m => m.type)).toEqual(['hello', 'reply.draft', 'reply.working', 'persona.state', 'sb.connection', 'obs.scene', 'chat.overlay.settings', 'chat.hidden', 'chat.restored', 'chat.message']);
  }, 10000);
});
