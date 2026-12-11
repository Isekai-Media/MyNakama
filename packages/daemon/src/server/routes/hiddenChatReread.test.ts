/**
 * Security's reread pins on hidden chat. Copy unchanged to
 *   packages/daemon/src/server/routes/hiddenChatReread.test.ts
 * Run: packages/daemon/node_modules/.bin/vitest run --no-cache src/server/routes/hiddenChatReread.test.ts
 * Expected on 7a8414d: all green; all worth keeping. (hiddenChatReview.test.ts stays as it is.)
 */
import Fastify, { type FastifyInstance } from 'fastify';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ChatStore } from '../../stream/chat/store.js';
import { EventBus } from '../../core/eventBus.js';
import { chatRoutes, publishSyntheticChat } from './chat.js';
import { installLocalControlGuard } from '../localControl.js';
import type { ChatEvent } from '../../stream/chat/types.js';

const root = new URL('../../../../../', import.meta.url);
const source = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MESSAGE = 'REREAD-HOSTILE-MESSAGE';
const NAME = 'Reread Hostile Name';
const line = (id: string, extra: Partial<ChatEvent> = {}): ChatEvent => ({ id, ts: Date.now(), platform: 'twitch', userId: 'u1', username: 'login_x', displayName: NAME, message: MESSAGE, ...extra });

let app: FastifyInstance; let store: ChatStore; let bus: EventBus; let seen: unknown[];
beforeEach(async () => {
  seen = []; app = Fastify(); store = new ChatStore({ sessionsDir: 'unused', appendVisibility: async () => {} });
  bus = new EventBus(); bus.subscribe(e => seen.push(e));
  installLocalControlGuard(app, { host: '127.0.0.1', port: 3743, panelPort: 1421 });
  await chatRoutes(app, { store, bus });
});
afterEach(async () => { await app.close(); });
const host = { host: '127.0.0.1:3743' };
const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url, headers: host, payload: payload as never });

describe('the hide answers as built', () => {
  it('the broadcast and the HTTP answer to a hide and to an unhide are the same metadata-only object (restores the equality the seat dropped)', async () => {
    publishSyntheticChat({ store, bus }, line('a'));
    seen.length = 0;
    const hidden = await post('/api/chat/hide', { chatEventId: 'a', scope: 'line' });
    expect(seen.at(-1)).toEqual(hidden.json());
    const markId = store.visibility().marks[0]!.id;
    const restored = await post('/api/chat/unhide', { markId });
    expect(seen.at(-1)).toEqual(restored.json());
    for (const body of [JSON.stringify(hidden.json().visibility.marks), JSON.stringify(restored.json().visibility.marks)]) expect([body.includes('displayName'), body.includes('preview')]).toEqual([false, false]);
  });

  it('only detail=1 opts in: every other spelling gets metadata only, and the detail answer still escapes nothing into marks that stay hidden elsewhere', async () => {
    publishSyntheticChat({ store, bus }, line('a'));
    await post('/api/chat/hide', { chatEventId: 'a', scope: 'user' });
    for (const query of ['', '?detail', '?detail=', '?detail=0', '?detail=true', '?detail=yes', '?detail=01', '?detail=1&detail=0', '?detail[]=1', '?Detail=1', '?detail=%201', '?details=1']) {
      const body = (await app.inject({ url: '/api/chat/hidden' + query, headers: host })).body;
      expect([query, body.includes(MESSAGE) || body.includes(NAME)]).toEqual([query, false]);
    }
    const detail = (await app.inject({ url: '/api/chat/hidden?detail=1', headers: host })).json();
    expect(detail.marks[0]).toMatchObject({ displayName: NAME, preview: MESSAGE });
  });

  it('a foreign browser origin cannot read the detail either', async () => {
    publishSyntheticChat({ store, bus }, line('a'));
    await post('/api/chat/hide', { chatEventId: 'a', scope: 'line' });
    const response = await app.inject({ url: '/api/chat/hidden?detail=1', headers: { ...host, origin: 'https://evil.example' } });
    expect(response.statusCode).toBe(403);
    expect(response.body.includes(MESSAGE)).toBe(false);
  });

  it('a repeated hide changes nothing a client could see: same revision, no second frame text, still hidden', async () => {
    publishSyntheticChat({ store, bus }, line('a'));
    await post('/api/chat/hide', { chatEventId: 'a', scope: 'line', control: 'desk' });
    const before = store.visibility();
    const again = await post('/api/chat/hide', { chatEventId: 'a', scope: 'line', control: 'streamer' });
    expect(again.statusCode).toBe(200);
    expect(store.visibility().revision).toBe(before.revision);
    expect(store.visibility().marks).toEqual(before.marks); // the first reported control stands
    expect(store.recent()).toEqual([]);
  });
});

describe('who can ask for the detail (source scan, green, keep)', () => {
  it('only HiddenList.tsx requests detail=1', () => {
    const files = ['packages/ui/src/components/moderation/HiddenList.tsx', 'packages/ui/src/store/chat.ts', 'packages/ui/src/hooks/useDaemonWs.ts',
      'packages/ui/src/pages/ChatOverlay.tsx', 'packages/ui/src/api/events.ts'];
    expect(files.map(f => [f.split('/').at(-1), /detail=1/.test(source(f))])).toEqual([
      ['HiddenList.tsx', true], ['chat.ts', false], ['useDaemonWs.ts', false], ['ChatOverlay.tsx', false], ['events.ts', false]]);
  });
  it('the shared store, the hook and the OBS page never read a mark\'s preview or name, and the OBS page does not render the list', () => {
    for (const f of ['packages/ui/src/store/chat.ts', 'packages/ui/src/hooks/useDaemonWs.ts', 'packages/ui/src/pages/ChatOverlay.tsx'])
      expect([f, /\.preview|preview:|ChatVisibilityDetail|ChatHiddenDetail/.test(source(f))]).toEqual([f, false]);
    expect(source('packages/ui/src/pages/ChatOverlay.tsx')).not.toMatch(/HiddenList|DeskLineFeed|ChatPanel/);
  });
  it('the WebSocket hello carries no visibility or marks', () => {
    expect(source('packages/daemon/src/server/ws.ts')).not.toMatch(/visibility|marks|ChatHidden/);
  });
  it('the store only yields detail when asked: every call site in the daemon source passes a literal or the exact query test', () => {
    const route = source('packages/daemon/src/server/routes/chat.ts');
    expect([...route.matchAll(/store\.visibility\(([^)]*)\)/g)].map(m => m[1])).toEqual(["req.query.detail === '1'"]);
    const store = source('packages/daemon/src/stream/chat/store.ts');
    expect([...store.matchAll(/this\.visibility\(([^)]*)\)/g)].map(m => m[1])).toEqual(['', '']); // hide and unhide results: default, no detail
  });
});
