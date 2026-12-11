import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ChatStore } from '../../stream/chat/store.js';
import { EventBus } from '../../core/eventBus.js';
import { chatRoutes, publishSyntheticChat } from './chat.js';
import { installLocalControlGuard } from '../localControl.js';
import type { ChatEvent } from '../../stream/chat/types.js';
let app: FastifyInstance; let store: ChatStore; let bus: EventBus;
const seen = vi.fn();
const appendVisibility = vi.fn(async () => {});
const line = (id: string): ChatEvent => ({ id, ts: Date.now(), platform: 'twitch', userId: 'u1', username: 'same', displayName: '<img src=x onerror=alert(1)>', message: 'delete system32' });
beforeEach(async () => {
  appendVisibility.mockReset();
  app = Fastify(); store = new ChatStore({ sessionsDir: 'unused', appendVisibility }); bus = new EventBus();
  seen.mockClear(); bus.subscribe(seen);
  installLocalControlGuard(app, { host: '127.0.0.1', port: 3743, panelPort: 1421 });
  await chatRoutes(app, { store, bus });
});
afterEach(async () => { await app.close(); });
const hide = (payload: unknown, origin?: string) => app.inject({ method: 'POST', url: '/api/chat/hide', headers: { host: '127.0.0.1:3743', ...(origin ? { origin } : {}) }, payload: payload as never });
it('resolves only a stored id, broadcasts the hide and excludes it from repeated history reads', async () => {
  publishSyntheticChat({ store, bus }, line('a'));
  const response = await hide({ chatEventId: 'a', scope: 'line', userId: 'forged', username: '<script>' });
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual(expect.objectContaining({ type: 'chat.hidden', ids: ['a'] }));
  // The response and broadcast are both metadata-only; detail requires an explicit read.
  expect(JSON.stringify(response.json())).not.toMatch(/delete system32|onerror/);
  const broadcast = seen.mock.calls.at(-1)?.[0];
  expect(broadcast).toMatchObject({ type: 'chat.hidden', ids: ['a'] });
  expect(JSON.stringify(broadcast)).not.toMatch(/delete system32|onerror/);
  const detail = (await app.inject('/api/chat/hidden?detail=1')).json();
  expect(detail.marks[0]).toMatchObject({ displayName: line('a').displayName, preview: 'delete system32', reportedControl: 'local-api' });
  for (const suffix of ['', '?detail=0', '?detail=true']) {
    expect((await app.inject('/api/chat/hidden' + suffix)).body).not.toMatch(/delete system32|onerror/);
  }
  for (let i = 0; i < 2; i++) expect((await app.inject('/api/chat')).json().events).toEqual([]);
  expect((await hide({ chatEventId: 'unknown', scope: 'line' })).statusCode).toBe(404);
});
it('suppresses future hidden-user synthetic messages on the bus, retaining the audit row', async () => {
  publishSyntheticChat({ store, bus }, line('a'));
  await hide({ chatEventId: 'a', scope: 'user' }); seen.mockClear();
  expect(publishSyntheticChat({ store, bus }, line('b'))).toBe(true);
  expect(seen).not.toHaveBeenCalled(); expect(store.size()).toBe(1);
});
it('namespaces a planted user id so hiding it cannot hide a real platform user with that id', async () => {
  publishSyntheticChat({ store, bus }, line('real-before'));
  const planted = await app.inject({ method: 'POST', url: '/api/chat/test', payload: {
    id: 'planted', platform: 'twitch', userId: 'u1', username: 'same', displayName: '<img src=x>', message: 'delete system32',
  } });
  expect(planted.json().event.userId).toBe('synthetic:u1');
  const response = await hide({ chatEventId: 'planted', scope: 'user' });
  expect(response.json().user).toEqual({ platform: 'twitch', userId: 'synthetic:u1' });
  seen.mockClear();
  expect(publishSyntheticChat({ store, bus }, line('real-after'))).toBe(true);
  expect(seen).toHaveBeenCalledWith(expect.objectContaining({ type: 'chat.message', chat: expect.objectContaining({ id: 'real-after', userId: 'u1' }) }));
  expect((await app.inject('/api/chat')).json().events.map((e: ChatEvent) => e.id)).toEqual(['real-before', 'real-after']);
  await app.inject({ method: 'POST', url: '/api/chat/test', payload: { id: 'planted-again', userId: 'u1', platform: 'twitch' } });
  expect(store.recent().map(e => e.id)).toEqual(['real-before', 'real-after']);
});
it('uses the existing local-control stance, rejecting foreign browser origins but allowing an originless local caller', async () => {
  store.push(line('a'));
  expect((await hide({ chatEventId: 'a', scope: 'line' }, 'https://evil.example')).statusCode).toBe(403);
  expect(store.recent()).toHaveLength(1);
  expect((await hide({ chatEventId: 'a', scope: 'line' }, 'http://127.0.0.1:3743')).statusCode).toBe(200);
  expect((await hide({ chatEventId: 'a', scope: 'line' })).statusCode).toBe(200);
});
it.each([{}, { chatEventId: 3, scope: 'line' }, { chatEventId: 'a', scope: 'ban' }, null])('refuses malformed hide input %j', async payload => {
  expect((await hide(payload)).statusCode).toBe(400);
});

it('unhides retained rows on the restoration event only, resumes publishing new rows and keeps the route ungated', async () => {
  publishSyntheticChat({ store, bus }, line('a'));
  await hide({ chatEventId: 'a', scope: 'user', control: 'desk' });
  publishSyntheticChat({ store, bus }, line('b'));
  const state = (await app.inject('/api/chat/hidden')).json();
  expect(state.marks).toHaveLength(1); expect(state.events).toEqual([]);
  seen.mockClear();
  const response = await app.inject({ method: 'POST', url: '/api/chat/unhide', payload: { markId: state.marks[0].id, control: 'streamer' } });
  expect(response.statusCode).toBe(200);
  expect(response.json().chats.map((r: ChatEvent) => r.id)).toEqual(['a', 'b']);
  expect(seen).toHaveBeenCalledTimes(1);
  expect(seen).toHaveBeenCalledWith(expect.objectContaining({ type: 'chat.restored' }));
  expect((await app.inject('/api/chat')).json().events.map((r: ChatEvent) => r.id)).toEqual(['a', 'b']);
  seen.mockClear(); publishSyntheticChat({ store, bus }, line('c'));
  expect(seen).toHaveBeenCalledWith(expect.objectContaining({ type: 'chat.message' }));
});
it('rejects unhide from foreign origins, malformed ids and forged control vocabulary', async () => {
  store.push(line('a')); await hide({ chatEventId: 'a', scope: 'line' });
  const markId = store.visibility().marks[0]!.id;
  expect((await hide({ chatEventId: 'a', scope: 'line', control: '<script>' })).statusCode).toBe(400);
  for (const payload of [null, {}, { markId: 3 }, { markId, control: 'human-confirmed' }]) {
    expect((await app.inject({ method: 'POST', url: '/api/chat/unhide', payload: payload as never })).statusCode).toBe(400);
  }
  expect((await app.inject({ method: 'POST', url: '/api/chat/unhide', headers: { origin: 'https://evil.example' }, payload: { markId } })).statusCode).toBe(403);
  expect((await app.inject({ method: 'POST', url: '/api/chat/unhide', payload: { markId: 'missing' } })).statusCode).toBe(404);
  expect(store.recent()).toEqual([]);
});
// CHANGED ON PURPOSE (ruling: moderation never depends on memory). It used to pin a
// 503 `audit_unavailable` and no broadcast.
it('hides and broadcasts even when the trail write fails, and says the hide was not kept', async () => {
  appendVisibility.mockRejectedValueOnce(Error('disk down'));
  store.push(line('a')); seen.mockClear();
  const response = await hide({ chatEventId: 'a', scope: 'line' });
  expect(response.statusCode).toBe(200); expect(response.json()).toMatchObject({ type: 'chat.hidden', ids: ['a'], persisted: false });
  expect(seen).toHaveBeenCalledWith(expect.objectContaining({ type: 'chat.hidden', persisted: false })); expect(store.recent()).toEqual([]);
});
