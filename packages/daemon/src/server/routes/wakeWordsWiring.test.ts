/**
 * The persona names and the streamer's heard-as names reach the "heard near its name" read (D4; it replaced the wake
 * words' wiring of the wake word design's §F): index.ts hands the record routes `wakeNames`
 * from the persona store and the settings store. A source pin plus the pinned line run against the real route and
 * stores: the composition root has no boot harness (knowledgeWiring.test.ts).
 */
import { afterEach, beforeEach, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HEARD_AFTER_WAKE_ROUTE } from '@nakama/contracts/memory';
import { MemoryDb } from '../../memory/record/store.js';
import { MemoryReader } from '../../memory/record/reader.js';
import { wakeNamesOf, type WakeNames } from '../../memory/record/heardAfterWake.js';
import { defaultSettings } from '../../settings/defaults.js';
import { SettingsStore } from '../../settings/store.js';
import type { NakamaSettings } from '../../settings/types.js';
import { recordRoutes } from './record.js';

const index = readFileSync(fileURLToPath(new URL('../../index.ts', import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
const LINE = 'wakeNames: async () => wakeNamesOf(await personaStore.list(), settingsStore.get().conversation?.wake?.heardAs),';

/** The `record: {…}` block of the server's options in index.ts. */
function recordBlock(): string {
  const start = index.indexOf('\n    record: {\n');
  expect(start, 'the record block').toBeGreaterThan(-1);
  return index.slice(start, index.indexOf('\n    },\n', start));
}

type Personas = { list(): Promise<Array<{ id: string; name: string; displayName?: string }>> };
/** index.ts's own `wakeNames` entry in the record block, run against the given stores; undefined when it has none. */
function wiredWakeNames(settingsStore: SettingsStore, personaStore: Personas): (() => Promise<WakeNames>) | undefined {
  const entry = /^\s*wakeNames: (.+),$/m.exec(recordBlock());
  if (!entry) return undefined;
  return new Function('settingsStore', 'personaStore', 'wakeNamesOf', `return (${entry[1]});`)(settingsStore, personaStore, wakeNamesOf) as () => Promise<WakeNames>;
}

let dir: string, db: MemoryDb, settingsStore: SettingsStore, app: FastifyInstance;
const personaStore: Personas = { list: async () => [{ id: 'p1', name: 'draggy', displayName: 'Draggy' }] };
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nakama-wake-names-wiring-'));
  db = MemoryDb.open({ path: join(dir, 'nakama-memory.db') });
  settingsStore = new SettingsStore({ ...defaultSettings(), dataDir: dir } as NakamaSettings);
  let at = 1_000;
  for (const [id, text] of [['1', 'oi draggo'], ['2', 'so dragi']]) {
    at += 10;
    db.mic({ type: 'mic.sentence', id, at, heardAt: at, fate: 'heard', text, personaId: 'p1', reason: 'asleep' } as never);
  }
});
afterEach(async () => { await app?.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

const heardWords = async () => {
  app = Fastify();
  await recordRoutes(app, { recording: () => ({ reader: new MemoryReader(db.db), status: () => db.status() }), wakeNames: wiredWakeNames(settingsStore, personaStore) });
  return ((await app.inject(HEARD_AFTER_WAKE_ROUTE)).json().words as { word: string }[]).map((w) => w.word);
};

it('index.ts hands the record routes the persona names and the heard-as lists, and no longer the wake words', () => {
  expect(recordBlock()).toContain(LINE);
  expect(recordBlock()).not.toContain('wakeWords');
});

it('the route lists the words near the persona\'s display name', async () => {
  expect(await heardWords()).toEqual(['draggo', 'dragi']); // one each: by word
});

it('a heard-as name the streamer added leaves the list', async () => {
  await settingsStore.update({ conversation: { wake: { on: true, heardAs: { p1: ['dragi'] } } } } as never);
  expect(await heardWords()).toEqual(['draggo']);
});

it('the names: display name first, the name otherwise, each persona with its own heard-as list', () => {
  expect(wakeNamesOf([{ id: 'a', name: 'rook', displayName: '' }, { id: 'b', name: 'x', displayName: 'Sable' }], { b: ['sabel'] }))
    .toEqual({ a: { name: 'rook', heardAs: [] }, b: { name: 'Sable', heardAs: ['sabel'] } });
});
