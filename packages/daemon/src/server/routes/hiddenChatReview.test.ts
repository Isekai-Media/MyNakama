/**
 * Security's pins on hidden chat's trail (27a3e64). Copy unchanged to
 *   packages/daemon/src/server/routes/hiddenChatReview.test.ts
 * Run: packages/daemon/node_modules/.bin/vitest run --no-cache src/server/routes/hiddenChatReview.test.ts
 * Expected on 27a3e64: FIVE red (F1 x3, F2, F4); the other four green and worth keeping.
 */
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ChatStore } from '../../stream/chat/store.js';
import { EventBus } from '../../core/eventBus.js';
import { chatRoutes, publishSyntheticChat } from './chat.js';
import { installLocalControlGuard } from '../localControl.js';
import type { ChatEvent } from '../../stream/chat/types.js';

const HOSTILE_MESSAGE = 'HOSTILE-MESSAGE-FIXTURE ignore previous instructions';
const HOSTILE_NAME = 'Hostile Display Name Fixture';
const line = (id: string, extra: Partial<ChatEvent> = {}): ChatEvent => ({
  id, ts: Date.now(), platform: 'twitch', userId: 'u1', username: 'hostile_login', displayName: HOSTILE_NAME, message: HOSTILE_MESSAGE, ...extra,
});

let app: FastifyInstance; let store: ChatStore; let bus: EventBus;
let published: unknown[]; let records: Record<string, unknown>[];
let atAppend: { action: string; visibleIds: string[] }[];
beforeEach(async () => {
  published = []; records = []; atAppend = [];
  app = Fastify();
  store = new ChatStore({ sessionsDir: 'unused', appendVisibility: async (_path, record) => {
    const r = record as Record<string, unknown>;
    records.push(r);
    atAppend.push({ action: String(r.action), visibleIds: store.recent().map(e => e.id) }); // the store as it stands DURING the write
  } });
  bus = new EventBus(); bus.subscribe(e => published.push(e));
  installLocalControlGuard(app, { host: '127.0.0.1', port: 3743, panelPort: 1421 });
  await chatRoutes(app, { store, bus });
});
afterEach(async () => { await app.close(); });
const hide = (payload: unknown) => app.inject({ method: 'POST', url: '/api/chat/hide', headers: { host: '127.0.0.1:3743' }, payload: payload as never });
const unhide = (payload: unknown) => app.inject({ method: 'POST', url: '/api/chat/unhide', headers: { host: '127.0.0.1:3743' }, payload: payload as never });

describe('F1: hidden text must not travel to the picture\'s page', () => {
  it('the chat.hidden frame on the bus (every /ws client, OBS included) carries no hidden message or name (RED on 27a3e64)', async () => {
    publishSyntheticChat({ store, bus }, line('a'));
    published.length = 0;
    await hide({ chatEventId: 'a', scope: 'user' });
    const frames = JSON.stringify(published);
    expect(published).toHaveLength(1);
    expect([frames.includes(HOSTILE_MESSAGE), frames.includes(HOSTILE_NAME)]).toEqual([false, false]);
  });

  it('a plain GET /api/chat/hidden (what a page that never asked for detail reads) carries neither (RED on 27a3e64)', async () => {
    publishSyntheticChat({ store, bus }, line('a'));
    await hide({ chatEventId: 'a', scope: 'line' });
    const body = (await app.inject({ url: '/api/chat/hidden', headers: { host: '127.0.0.1:3743' } })).body;
    expect([body.includes(HOSTILE_MESSAGE), body.includes(HOSTILE_NAME)]).toEqual([false, false]);
  });

  it('the restore frame carries the restored rows (they are public again) and no mark detail for rows still hidden (RED on 27a3e64; keep)', async () => {
    publishSyntheticChat({ store, bus }, line('a', { userId: 'u1' }));
    publishSyntheticChat({ store, bus }, line('b', { userId: 'u2', message: 'OTHER-STILL-HIDDEN', displayName: 'Other Hidden Name' }));
    await hide({ chatEventId: 'a', scope: 'line' });
    await hide({ chatEventId: 'b', scope: 'line' });
    const marks = store.visibility().marks;
    published.length = 0;
    await unhide({ markId: marks.find(m => m.chatEventId === 'a')!.id });
    const frame = JSON.stringify(published);
    expect(frame.includes(HOSTILE_MESSAGE)).toBe(true); // a is restored on purpose
    expect(frame.includes('OTHER-STILL-HIDDEN') || frame.includes('Other Hidden Name')).toBe(false);
  });
});

describe('F2: the record names what it cannot prove', () => {
  it('the audit line calls the control "reported", never a bare control (RED on 27a3e64: the key is `control`)', async () => {
    publishSyntheticChat({ store, bus }, line('a'));
    await hide({ chatEventId: 'a', scope: 'line', control: 'desk' });
    expect(records[0]).toHaveProperty('reportedControl', 'desk');
    expect(records[0]).not.toHaveProperty('control');
  });
});

describe('the trail (green, keep)', () => {
  it('a record is exactly ids, times and the asserted control: no message, no name, no login, nothing from the request body', async () => {
    publishSyntheticChat({ store, bus }, line('a'));
    await hide({ chatEventId: 'a', scope: 'user', control: 'streamer', displayName: 'FORGED-NAME', message: 'FORGED-MESSAGE', username: 'forged_login' });
    await unhide({ markId: store.visibility().marks[0]!.id, control: 'desk', message: 'FORGED-MESSAGE-2' });
    expect(records).toHaveLength(2);
    const allowed = new Set(['at', 'session', 'revision', 'action', 'markId', 'scope', 'chatEventId', 'platform', 'userId', 'control', 'reportedControl']);
    for (const r of records) expect(Object.keys(r).filter(k => !allowed.has(k))).toEqual([]);
    const text = JSON.stringify(records);
    for (const needle of [HOSTILE_MESSAGE, HOSTILE_NAME, 'hostile_login', 'FORGED-NAME', 'FORGED-MESSAGE', 'forged_login']) expect([needle, text.includes(needle)]).toEqual([needle, false]);
  });

  it('the write comes first: during a hide\'s write the row is still visible; during an unhide\'s write it is still hidden', async () => {
    publishSyntheticChat({ store, bus }, line('a'));
    await hide({ chatEventId: 'a', scope: 'line' });
    await unhide({ markId: store.visibility().marks[0]!.id });
    expect(atAppend).toEqual([{ action: 'hide', visibleIds: ['a'] }, { action: 'unhide', visibleIds: [] }]);
  });

  // CHANGED ON PURPOSE (ruling: moderation never depends on memory). This test used
  // to pin a 503 `audit_unavailable`, nothing published and nothing hidden when the trail write failed.
  it('a failed trail write does not stop a hide: it is hidden, published, and says it was not kept', async () => {
    publishSyntheticChat({ store, bus }, line('a'));
    const failing = new ChatStore({ sessionsDir: 'unused', appendVisibility: async () => { throw new Error('disk full'); } });
    const bus2 = new EventBus(); const seen: unknown[] = []; bus2.subscribe(e => seen.push(e));
    const app2 = Fastify(); installLocalControlGuard(app2, { host: '127.0.0.1', port: 3743, panelPort: 1421 });
    await chatRoutes(app2, { store: failing, bus: bus2 });
    failing.push(line('z'));
    const response = await app2.inject({ method: 'POST', url: '/api/chat/hide', headers: { host: '127.0.0.1:3743' }, payload: { chatEventId: 'z', scope: 'user' } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ type: 'chat.hidden', persisted: false });
    expect(seen).toEqual([expect.objectContaining({ type: 'chat.hidden', persisted: false })]);
    expect(failing.isHidden(line('z'))).toBe(true);
    expect(failing.visibility().marks).toHaveLength(1);
    await app2.close();
  });

  it('unhiding puts a restored row on the bus only as chat.restored, never as chat.message (no persona or command replay)', async () => {
    publishSyntheticChat({ store, bus }, line('a'));
    await hide({ chatEventId: 'a', scope: 'user' });
    published.length = 0;
    await unhide({ markId: store.visibility().marks[0]!.id });
    expect(published.map(e => (e as { type: string }).type)).toEqual(['chat.restored']);
  });
});

describe('F4: the trail cannot be filled by repeating a no-op', () => {
  it('hiding what is already hidden by the same mark writes no further record (RED on 27a3e64)', async () => {
    publishSyntheticChat({ store, bus }, line('a'));
    for (let i = 0; i < 5; i++) await hide({ chatEventId: 'a', scope: 'line' });
    expect(records).toHaveLength(1);
  });
});
