/** The Memory section's routes: read only, paged at 200, every id Nakama's own number, and a hidden
 *  line's words only on the opt-in. What comes back is saved text: data, never markup. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChatEvent } from '../../stream/chat/types.js';
import { MemoryDb } from '../../memory/record/store.js';
import { MemoryReader } from '../../memory/record/reader.js';
import { RECORD_PAGE_MAX, recordRoutes, type RecordLine } from './record.js';

let dir: string, db: MemoryDb, app: FastifyInstance;
const chat = (id: string, ts: number, over: Partial<ChatEvent> = {}): ChatEvent =>
  ({ id, platform: 'twitch', username: 'sam', displayName: 'Sam', userId: 'u1', message: `line ${id}`, ts, ...over }) as ChatEvent;
const get = async (url: string) => { const r = await app.inject(url); return { status: r.statusCode, body: r.json() }; };

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'nakama-record-routes-'));
  db = MemoryDb.open({ path: join(dir, 'nakama-memory.db') });
  db.startSession({ id: 'first', startedAt: 1000, source: 'streamerbot', platforms: ['twitch'] });
  db.startSession({ id: 'second', startedAt: 5000, source: 'persona-on', platforms: [] });
  app = Fastify();
  await recordRoutes(app, { recording: () => ({ reader: new MemoryReader(db.db), status: () => db.status() }) });
});
afterEach(async () => { await app.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

describe('GET /api/record/status', () => {
  it('names the file, its size, its rows, the newest saved line and the lines waiting', async () => {
    db.chat(chat('a', 1100), 'first');
    db.chat(chat('b', 1200), 'first');
    const { body } = await get('/api/record/status');
    expect(body).toMatchObject({ on: true, path: join(dir, 'nakama-memory.db'), rows: 2, lastSavedAt: 1200, waiting: 0, state: 'ok' });
    expect(body.bytes).toBeGreaterThan(0);
  });

  it('says so plainly when the store is off, and every list is refused', async () => {
    const off = Fastify();
    await recordRoutes(off, { recording: () => null });
    expect((await off.inject('/api/record/status')).json()).toEqual({ on: false });
    expect((await off.inject('/api/record/sessions')).statusCode).toBe(503);
    await off.close();
  });
});

describe('sessions', () => {
  it('lists the streams newest first, each with its own number', async () => {
    const { body } = await get('/api/record/sessions');
    expect(body.rows.map((s: { startedAt: number }) => s.startedAt)).toEqual([5000, 1000]);
    expect(body.rows.every((s: { id: unknown }) => typeof s.id === 'number')).toBe(true);
    expect(JSON.stringify(body)).not.toContain('"first"'); // the session's text id never leaves the daemon
  });

  it('a stream opens as a page of at most 200 lines in time order, continued from the last row seen', async () => {
    for (let i = 0; i < RECORD_PAGE_MAX + 50; i++) db.chat(chat(`c${i}`, 2000 + i), 'first');
    const first = (await get('/api/record/sessions')).body.rows[1].id as number;
    const page = (await get(`/api/record/sessions/${first}/lines`)).body;
    expect(RECORD_PAGE_MAX).toBe(200);
    expect(page.rows).toHaveLength(RECORD_PAGE_MAX);
    expect(page.more).toBe(true);
    expect(page.rows[0].text).toBe('line c0');
    const next = (await get(`/api/record/sessions/${first}/lines?after=${page.rows.at(-1).id}`)).body;
    expect(next.rows).toHaveLength(50);
    expect(next.more).toBe(false);
    expect(next.rows[0].text).toBe(`line c${RECORD_PAGE_MAX}`);
    // No way to ask for more than a page.
    expect((await get(`/api/record/sessions/${first}/lines?limit=100000`)).body.rows).toHaveLength(RECORD_PAGE_MAX);
  });

  it('each line carries when, who and its kind: mic, chat, mention, event, companion reply', async () => {
    db.mic({ type: 'mic.sentence', id: 'm1', text: 'hello chat', heardAt: 1050, at: 1060, fate: 'answered' } as never);
    db.chat(chat('a', 1100), 'first');
    db.chat(chat('b', 1200), 'first');
    db.setMention('b', 'twitch');
    db.event({ type: 'alert', kind: 'follow', platform: 'twitch', user: 'Kit', ts: 1300 }, 'first');
    db.chatReply({ ts: 1400, personaId: 'haru', chatId: 'b', text: 'hi Sam', platform: 'twitch', action: 'send' }, 'first');
    const first = (await get('/api/record/sessions')).body.rows[1].id as number;
    const rows = (await get(`/api/record/sessions/${first}/lines`)).body.rows as RecordLine[];
    expect(rows.map((r) => [r.kind, r.who, r.text, r.ts])).toEqual([
      ['mic', 'Streamer', 'hello chat', 1050],
      ['chat', 'Sam', 'line a', 1100],
      ['mention', 'Sam', 'line b', 1200],
      ['event', 'Kit', 'follow', 1300],
      ['reply', 'haru', 'hi Sam', 1400],
    ]);
    expect(rows.every((r) => r.session === first)).toBe(true);
  });

  it('refuses an id that is not a number, and a cursor that is not one', async () => {
    for (const bad of ['first', '1;DROP', '-1', '1.5', '0x10', '%27%20OR%201=1']) {
      expect((await get(`/api/record/sessions/${bad}/lines`)).status, bad).toBe(400);
      expect((await get(`/api/record/viewers/${bad}/lines`)).status, bad).toBe(400);
    }
    expect((await get('/api/record/sessions/1/lines?after=abc')).status).toBe(400);
    expect((await get('/api/record/since?after=abc')).status).toBe(400);
    expect((await get('/api/record/since')).status).toBe(400);
    expect((await get('/api/record/viewers?before=x')).status).toBe(400);
    expect((await get('/api/record/sessions/999/lines')).status).toBe(404);
  });
});

describe('viewers', () => {
  it('lists viewers most recently seen first, finds one by name, and reads their lines across streams newest first', async () => {
    db.chat(chat('a', 1100), 'first');
    db.chat(chat('b', 5100), 'second');
    db.chat(chat('k', 1150, { username: 'kit', displayName: 'Kit', userId: 'u2' }), 'first');
    const all = (await get('/api/record/viewers')).body.rows;
    expect(all.map((v: { displayName: string }) => v.displayName)).toEqual(['Sam', 'Kit']);
    const found = (await get('/api/record/viewers?q=ki')).body.rows;
    expect(found.map((v: { displayName: string }) => v.displayName)).toEqual(['Kit']);
    // A name is matched as text: a LIKE wildcard in it is not a wildcard.
    expect((await get('/api/record/viewers?q=%25')).body.rows).toEqual([]);
    const sam = all[0].id as number;
    const lines = (await get(`/api/record/viewers/${sam}/lines`)).body.rows as RecordLine[];
    expect(lines.map((l) => [l.text, l.sessionStartedAt])).toEqual([['line b', 5000], ['line a', 1000]]);
    const older = (await get(`/api/record/viewers/${sam}/lines?before=${lines[0]!.id}`)).body.rows as RecordLine[];
    expect(older.map((l) => l.text)).toEqual(['line a']);
  });

  // Paged at about 50 users, and the search reaches everyone.
  it('reads the list fifty at a time, continues from the last one seen, and finds a name in the whole store', async () => {
    for (let i = 0; i < 120; i++) db.chat(chat(`v${i}`, 2000 + i, { username: `viewer${i}`, displayName: `Viewer ${i}`, userId: `id${i}` }), 'first');
    const first = (await get('/api/record/viewers')).body;
    expect(first.rows).toHaveLength(50);
    expect(first.more).toBe(true);
    expect(first.rows[0].displayName).toBe('Viewer 119');
    const second = (await get(`/api/record/viewers?before=${first.rows.at(-1).id}`)).body;
    expect(second.rows.map((v: { displayName: string }) => v.displayName).slice(0, 2)).toEqual(['Viewer 69', 'Viewer 68']);
    const third = (await get(`/api/record/viewers?before=${second.rows.at(-1).id}`)).body;
    expect(third.rows).toHaveLength(20);
    expect(third.more).toBe(false);
    // The oldest viewer is on no page yet shown; the search still finds them.
    expect((await get('/api/record/viewers?q=viewer0')).body.rows.map((v: { displayName: string }) => v.displayName)).toEqual(['Viewer 0']);
    // A page's size can be asked, never past the most any list returns, and never as anything but a number.
    expect((await get('/api/record/viewers?limit=10')).body).toMatchObject({ more: true, rows: { length: 10 } });
    expect((await get('/api/record/viewers?limit=9999')).body.rows).toHaveLength(120);
    for (const bad of ['0', '-1', 'x', '1e3']) expect((await get(`/api/record/viewers?limit=${bad}`)).status, bad).toBe(400);
  });

  // Platforms first, then the viewers who messaged there, so one name never shows twice in a list.
  it('lists one platform\'s viewers when asked, a name search inside it too, and refuses a platform it does not know', async () => {
    db.chat(chat('a', 1100), 'first');
    db.chat(chat('y', 1200, { platform: 'youtube', userId: 'yt1' }), 'first');
    db.chat(chat('k', 1300, { platform: 'kick', username: 'kit', displayName: 'Kit', userId: 'k1' }), 'first');
    const names = async (url: string) => (await get(url)).body.rows.map((v: { displayName: string; platform: string }) => `${v.displayName}@${v.platform}`);
    expect(await names('/api/record/viewers')).toEqual(['Kit@kick', 'Sam@youtube', 'Sam@twitch']);
    expect(await names('/api/record/viewers?platform=twitch')).toEqual(['Sam@twitch']);
    expect(await names('/api/record/viewers?platform=youtube')).toEqual(['Sam@youtube']);
    expect(await names('/api/record/viewers?platform=kick&q=sa')).toEqual([]);
    expect(await names('/api/record/viewers?platform=youtube&q=sa')).toEqual(['Sam@youtube']);
    const page = (await get('/api/record/viewers?platform=twitch&limit=1')).body;
    expect(page).toMatchObject({ more: true, rows: [{ platform: 'twitch' }] });
    for (const bad of ['TWITCH', 'x', 'twitch%27']) expect((await get(`/api/record/viewers?platform=${bad}`)).status, bad).toBe(400);
  });
});

describe('since', () => {
  it('returns only the rows saved after the id, oldest first, a page at most', async () => {
    db.chat(chat('a', 1100), 'first');
    db.chat(chat('b', 1200), 'first');
    const all = (await get('/api/record/since?after=0')).body.rows as RecordLine[];
    expect(all.map((r) => r.text)).toEqual(['line a', 'line b']);
    expect((await get(`/api/record/since?after=${all[1]!.id}`)).body.rows).toEqual([]);
    db.chat(chat('c', 1300), 'first');
    expect((await get(`/api/record/since?after=${all[1]!.id}`)).body.rows.map((r: RecordLine) => r.text)).toEqual(['line c']);
  });
});

describe('tags', () => {
  it('a test line is marked; a hidden line is marked and its words and name come back only on the opt-in', async () => {
    db.chat(chat('t', 1100, { test: true, message: 'a test line' }), 'first');
    db.chat(chat('h', 1200, { message: 'buy followers at spam.example' }), 'first', true);
    const plain = (await get('/api/record/since?after=0')).body.rows as RecordLine[];
    expect(plain.map((r) => [r.test, r.hidden, r.text, r.who])).toEqual([[true, false, 'a test line', 'Sam'], [false, true, '', '']]);
    expect(JSON.stringify(plain)).not.toContain('spam.example');
    const shown = (await get('/api/record/since?after=0&detail=1')).body.rows as RecordLine[];
    expect(shown[1]).toMatchObject({ hidden: true, text: 'buy followers at spam.example', who: 'Sam' });
  });

  it('viewer text comes back as the same characters, as a JSON string and nothing else', async () => {
    const text = '<b>bold</b> <a href="https://x.example">x</a> [l](javascript:alert(1))';
    db.chat(chat('x', 1100, { message: text, displayName: '<i>Sam</i>' }), 'first');
    const r = await app.inject('/api/record/since?after=0');
    expect(r.headers['content-type']).toMatch(/^application\/json/);
    expect(r.json().rows[0]).toMatchObject({ text, who: '<i>Sam</i>' });
  });
});

it('the routes only read: no write verb is registered under /api/record for the lists', async () => {
  for (const method of ['POST', 'PUT', 'DELETE'] as const) {
    expect((await app.inject({ method, url: '/api/record/sessions' })).statusCode).toBe(404);
    expect((await app.inject({ method, url: '/api/record/since?after=0' })).statusCode).toBe(404);
  }
});
