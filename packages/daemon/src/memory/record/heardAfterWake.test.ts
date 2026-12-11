/**
 * The record's side of wake mode (the wake word design, §A, §F and §G): a woken ask keeps its wake id and the heard
 * rows it was given (in `data`, no migration); a heard row reads as "heard, not sent"; and the read-only "heard after a
 * wake word" list shows how the mic writes the companion's name, so the streamer can type the spellings he heard.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HEARD_AFTER_WAKE_ROUTE, HEARD_AFTER_WAKE_ROWS_MAX, HEARD_AFTER_WAKE_WORDS_MAX, type HeardAfterWake } from '@nakama/contracts/memory';
import type { MicSentenceFate } from '@nakama/contracts/events';
import { recordRoutes } from '../../server/routes/record.js';
import { heardAfterWake, NEAR_NAME_EDITS, type WakeNames } from './heardAfterWake.js';
import { recordLine } from './lines.js';
import { MemoryReader } from './reader.js';
import { MemoryDb } from './store.js';

let dir: string, db: MemoryDb;
let at = 1_000;
const mic = (id: string, text: string, fate: MicSentenceFate, more: Record<string, unknown> = {}) => {
  at += 10;
  db.mic({ type: 'mic.sentence', id, at, heardAt: at, fate, text, personaId: 'p1', ...(fate === 'heard' ? { reason: 'asleep' } : {}), ...more });
};
const rows = () => new MemoryReader(db.db).since(0);
const DRAGGY: WakeNames = { p1: { name: 'Draggy', heardAs: [] } };
const read = (names: WakeNames = DRAGGY) => heardAfterWake(new MemoryReader(db.db), names);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nakama-heard-record-'));
  db = MemoryDb.open({ path: join(dir, 'nakama-memory.db') });
  at = 1_000;
});
afterEach(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

describe('the record keeps a woken ask\'s wake id and its context rows, in data', () => {
  it('saves wakeId and contextIds beside the fate, and a sentence with none keeps the old shape', () => {
    mic('h1', 'chat, look at this', 'heard');
    mic('a1', 'what do you think', 'answered', { wakeId: 'w-1', contextIds: ['h1'] });
    mic('a2', 'and you?', 'answered');
    const [h1, a1, a2] = rows();
    expect(a1!.data).toEqual({ fate: 'answered', at: a1!.ts, wakeId: 'w-1', contextIds: ['h1'] });
    expect(a2!.data).toEqual({ fate: 'answered', at: a2!.ts });
    expect(h1!.data).toEqual({ fate: 'heard', reason: 'asleep', at: h1!.ts });
  });
});

describe('RecordLine.sent: false for a heard row, true for every other fate', () => {
  it('marks each mic line, and leaves it off every other kind', () => {
    const fates: MicSentenceFate[] = ['answered', 'unanswered', 'held', 'dropped', 'discarded', 'heard'];
    fates.forEach((f, i) => mic(`m${i}`, `line ${f}`, f));
    db.chat({ id: 'c1', platform: 'twitch', username: 'sam', displayName: 'Sam', userId: 'u1', message: 'hi', ts: at + 1 } as never, null);
    const lines = rows().map((e) => recordLine(e, false));
    expect(lines.slice(0, 6).map((l) => l.sent)).toEqual([true, true, true, true, true, false]);
    expect('sent' in lines[6]!).toBe(false);
  });
});

describe('the heard-near-its-name read (D4)', () => {
  it('counts heard words within two letters of the persona\'s name that did not wake it, most heard first; with the newest time', () => {
    mic('1', 'so dragi, test', 'heard');
    mic('2', 'the draggo is up', 'heard');
    mic('3', 'yo dragi', 'heard');
    mic('4', 'two dragons flew by', 'heard'); // 'dragons' is three letters off Draggy
    mic('5', 'okay chat', 'heard');
    mic('6', 'dragi you there', 'answered'); // sent: not a miss, never read
    const out = read();
    expect(NEAR_NAME_EDITS).toBe(2);
    expect(out).toEqual<HeardAfterWake>({ v: 1, rows: 5, words: [
      { word: 'dragi', count: 2, lastAt: rows()[2]!.ts },
      { word: 'draggo', count: 1, lastAt: rows()[1]!.ts },
    ] });
  });

  it('never lists the name itself or a heard-as name already on its list; each row is read against ITS persona', () => {
    mic('1', 'Draggy and rudi and dragi', 'heard');
    mic('2', 'rudi again, tovor', 'heard', { personaId: 'p2' });
    const names: WakeNames = { p1: { name: 'Draggy', heardAs: ['dragi'] }, p2: { name: 'Tovar', heardAs: [] } };
    expect(read(names).words.map((w) => w.word)).toEqual(['tovor']); // 'rudi' is far from Tovar; p1's rudi is not read
  });

  it('a short name lists only one letter off, so the common words around it stay out', () => {
    mic('1', 'the rex rax rose red', 'heard');
    expect(read({ p1: { name: 'Rex', heardAs: [] } }).words.map((w) => w.word)).toEqual(['rax', 'red']);
  });

  it('a row of a persona with no name known is read as nothing', () => {
    mic('1', 'dragi', 'heard', { personaId: 'gone' });
    expect(read()).toEqual({ v: 1, rows: 1, words: [] });
  });

  it('reads only the newest rows it may, returns at most the words it may', () => {
    for (let i = 0; i < HEARD_AFTER_WAKE_WORDS_MAX + 5; i++) mic(`w${i}`, `so drag${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`, 'heard');
    expect(read().words).toHaveLength(HEARD_AFTER_WAKE_WORDS_MAX);
    for (let i = 0; i < HEARD_AFTER_WAKE_ROWS_MAX; i++) mic(`n${i}`, 'nothing to see', 'heard');
    expect(read()).toEqual({ v: 1, rows: HEARD_AFTER_WAKE_ROWS_MAX, words: [] }); // the older misses are past the window
  });

  it('is read only: reading it twice changes nothing in the record', () => {
    mic('1', 'so dragi', 'heard');
    const before = rows();
    read(); read();
    expect(rows()).toEqual(before);
  });
});

describe(`GET ${HEARD_AFTER_WAKE_ROUTE}`, () => {
  let app: FastifyInstance;
  afterEach(async () => { await app.close(); });

  it('answers the read, with the names from the daemon', async () => {
    mic('1', 'so dragi', 'heard');
    app = Fastify();
    await recordRoutes(app, { recording: () => ({ reader: new MemoryReader(db.db), status: () => db.status() }), wakeNames: async () => DRAGGY });
    const r = await app.inject(HEARD_AFTER_WAKE_ROUTE);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ v: 1, rows: 1, words: [{ word: 'dragi', count: 1 }] });
  });

  it('with no names it lists nothing, and is refused while the store is off', async () => {
    mic('1', 'so dragi', 'heard');
    app = Fastify();
    await recordRoutes(app, { recording: () => ({ reader: new MemoryReader(db.db), status: () => db.status() }) });
    expect((await app.inject(HEARD_AFTER_WAKE_ROUTE)).json()).toEqual({ v: 1, rows: 1, words: [] });
    const off = Fastify();
    await recordRoutes(off, { recording: () => null });
    expect((await off.inject(HEARD_AFTER_WAKE_ROUTE)).statusCode).toBe(503);
    await off.close();
  });
});
