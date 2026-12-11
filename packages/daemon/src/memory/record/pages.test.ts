/** A stream's transcript written as Markdown on request. It is made from the rows each time, viewer
 *  text in it is inert, and it is only ever written: nothing reads it back. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import Fastify from 'fastify';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ChatEvent } from '../../stream/chat/types.js';
import { streamPageRel } from '../knowledge/paths.js';
import { recordRoutes } from '../../server/routes/record.js';
import { PAGE_MAX, MemoryReader } from './reader.js';
import { MemoryDb } from './store.js';
import { HIDDEN_LINE, writeStreamPage } from './pages.js';

let dir: string, root: string, db: MemoryDb, reader: MemoryReader;
const START = Date.UTC(2026, 10, 12, 20, 0, 0);
const chat = (id: string, offset: number, over: Partial<ChatEvent> = {}): ChatEvent =>
  ({ id, platform: 'twitch', username: 'sam', displayName: 'Sam', userId: 'u1', message: `line ${id}`, ts: START + offset, ...over }) as ChatEvent;
const now = () => new Date(START + 3_600_000);
const page = (index: number) => writeStreamPage({ reader, root, sessionIndex: index, now });
const first = () => reader.sessionsPage({})[0]!.index;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nakama-pages-test-'));
  root = join(dir, 'Nakama');
  db = MemoryDb.open({ path: join(dir, 'nakama-memory.db') });
  reader = new MemoryReader(db.db);
  db.startSession({ id: 'one', startedAt: START, source: 'streamerbot', platforms: ['twitch'] });
  mkdirSync(root, { recursive: true });
});
afterEach(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

it('a stream page holds its lines in time order, each with its time, who and kind', async () => {
  db.chat(chat('b', 2000), 'one');
  db.mic({ type: 'mic.sentence', id: 'm1', text: 'hello chat', heardAt: START + 1000, at: START + 1500, fate: 'answered' });
  db.event({ type: 'alert', kind: 'follow', platform: 'twitch', user: 'Kit', ts: START + 3000 }, 'one');
  db.chatReply({ ts: START + 4000, personaId: 'haru', chatId: 'b', text: 'hi Sam', platform: 'twitch', action: 'send' }, 'one');
  const out = (await page(first()))!;
  expect(out.rel).toBe(streamPageRel(new Date(START), first()));
  expect(out.rel).toBe(`streams/2026-11-12-stream-${first()}.md`);
  expect(out.lines).toBe(4);
  const text = readFileSync(out.path, 'utf8');
  expect(out.path).toBe(join(root, 'streams', `2026-11-12-stream-${first()}.md`));
  const body = text.split('\n').filter((l) => l.startsWith('- '));
  expect(body).toEqual([
    '- 20:00:01 **Streamer** (mic): hello chat',
    '- 20:00:02 **Sam** (chat): line b',
    '- 20:00:03 **Kit** (event): follow',
    '- 20:00:04 **haru** (companion reply): hi Sam',
  ]);
  expect(text).toMatch(/safe to delete/i);
});

it('a long stream is read a page at a time and written whole', async () => {
  for (let i = 0; i < PAGE_MAX * 2 + 7; i++) db.chat(chat(`c${i}`, i), 'one');
  const out = (await page(first()))!;
  expect(out.lines).toBe(PAGE_MAX * 2 + 7);
  const body = readFileSync(out.path, 'utf8').split('\n').filter((l) => l.startsWith('- '));
  expect(body).toHaveLength(PAGE_MAX * 2 + 7);
  expect(body.at(-1)).toContain(`line c${PAGE_MAX * 2 + 6}`);
});

it('viewer text with Markdown or HTML in it comes out inert, and cannot start a line of its own', async () => {
  const hostile = '<script>alert(1)</script> [[Secret Note]] `code` \n# A heading\n- a list item\n---\n$= dv.pages() <img src=x onerror=alert(1)>';
  db.chat(chat('x', 1000, { message: hostile, displayName: '[[Admin]]\n# Owner <b>' }), 'one');
  const text = readFileSync((await page(first()))!.path, 'utf8');
  expect(text).not.toContain('<script');
  expect(text).not.toContain('<img');
  expect(text).not.toContain('<b>');
  expect(text).not.toContain('[[');
  expect(text).not.toContain('`');
  expect(text).not.toContain('$=');
  expect(text).not.toMatch(/\bdv\./);
  // One row is one line: the viewer's own line breaks did not make a heading, a list item or a rule.
  const lines = text.split('\n');
  expect(lines.filter((l) => l.startsWith('- '))).toHaveLength(1);
  expect(lines.filter((l) => /^#\s/.test(l))).toHaveLength(1); // the page's own title, nothing else
  expect(lines.filter((l) => l.trim() === '---')).toHaveLength(2); // the page's own frontmatter, nothing else
  expect(text).toContain('A heading'); // the words are kept
});

it('a test line is marked, and a hidden line is listed without its words or its name', async () => {
  db.chat(chat('t', 1000, { test: true, message: 'a test line' }), 'one');
  db.chat(chat('h', 2000, { message: 'buy followers at spam.example', displayName: 'Spammer', userId: 'u9', username: 'spammer' }), 'one', true);
  const body = readFileSync((await page(first()))!.path, 'utf8');
  expect(body).toContain('- 20:00:01 **Sam** (chat, test): a test line');
  expect(body).toContain(`- 20:00:02 (chat): ${HIDDEN_LINE}`);
  expect(body).not.toContain('spam.example');
  expect(body).not.toContain('Spammer');
});

it('a second request replaces the page: it is made again from the rows, never appended', async () => {
  db.chat(chat('a', 1000), 'one');
  const one = (await page(first()))!;
  writeFileSync(one.path, `${readFileSync(one.path, 'utf8')}\n- a line someone typed into the file\n`);
  db.chat(chat('b', 2000), 'one');
  const two = (await page(first()))!;
  expect(two.path).toBe(one.path);
  const text = readFileSync(two.path, 'utf8');
  expect(text.split('\n').filter((l) => l.startsWith('- '))).toEqual(['- 20:00:01 **Sam** (chat): line a', '- 20:00:02 **Sam** (chat): line b']);
  expect(readdirSync(join(root, 'streams'))).toEqual([`2026-11-12-stream-${first()}.md`]); // one file, no leftover
});

it('a stream that is not there writes nothing', async () => {
  expect(await page(999)).toBeNull();
  expect(existsSync(join(root, 'streams'))).toBe(false);
});

it('the page is only ever written: nothing in the daemon reads it back', () => {
  const src = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
  expect(src('./pages.ts')).not.toMatch(/readFile|readdir/);
  // Its path rule has two users: the writer, and this test.
  for (const file of ['../../cli/pty/inject.ts', '../../avatar/streamStats.ts', '../../avatar/conversation.ts', '../../stream/chat/dispatcher.ts', './recorder.ts', './viewerRecall.ts', '../../index.ts']) {
    expect(src(file), file).not.toContain('streamPageRel');
  }
});

it('the route writes the page for a stream by its own number, and refuses anything else', async () => {
  db.chat(chat('a', 1000), 'one');
  const app = Fastify();
  await recordRoutes(app, { recording: () => ({ reader, status: () => db.status() }), page: (index) => writeStreamPage({ reader, root, sessionIndex: index, now }) });
  const ok = await app.inject({ method: 'POST', url: `/api/record/sessions/${first()}/page`, payload: { path: 'C:\\elsewhere.md' } });
  expect(ok.statusCode).toBe(200);
  expect(ok.json()).toEqual({ ok: true, path: join(root, 'streams', `2026-11-12-stream-${first()}.md`), lines: 1 });
  expect(existsSync('C:\\elsewhere.md')).toBe(false);
  expect((await app.inject({ method: 'POST', url: '/api/record/sessions/one/page' })).statusCode).toBe(400);
  expect((await app.inject({ method: 'POST', url: '/api/record/sessions/0/page' })).statusCode).toBe(404);
  expect((await app.inject({ method: 'POST', url: '/api/record/sessions/999/page' })).statusCode).toBe(404);
  await app.close();
});
