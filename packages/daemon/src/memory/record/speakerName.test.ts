/** The user's own lines read back under the name they asked to be called (the daemon half):
 *  the Memory section's session and viewer history, the live refresh and the stream page. The name is read from the
 *  settings at read time, so no saved row is rewritten; a companion line keeps the persona that wrote it. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MemoryDb } from './store.js';
import { MemoryReader } from './reader.js';
import { recordStore } from './location.js';
import { STREAMER_NAME, recordLine } from './lines.js';
import { writeStreamPage } from './pages.js';
import { recordRoutes, type RecordLine } from '../../server/routes/record.js';

let dir: string, db: MemoryDb, reader: MemoryReader, app: FastifyInstance;
const settings = { userName: null as unknown, memory: {} };
const store = () => recordStore({ settings: { get: () => settings as never, setMemory: async () => undefined }, dataDir: dir, cloud: () => false, recording: () => null });
const lines = async (): Promise<RecordLine[]> => {
  const first = (await app.inject('/api/record/sessions')).json().rows[0].id as number;
  return (await app.inject(`/api/record/sessions/${first}/lines`)).json().rows as RecordLine[];
};
const said = () => {
  db.mic({ type: 'mic.sentence', id: 'm1', text: 'hello chat', heardAt: 1050, at: 1060, fate: 'answered' } as never);
  db.chatReply({ ts: 1400, personaId: 'rudeus', chatId: 'c1', text: 'hi', platform: 'twitch', action: 'send' }, 'first');
};

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'nakama-speaker-name-'));
  db = MemoryDb.open({ path: join(dir, 'nakama-memory.db') });
  reader = new MemoryReader(db.db);
  db.startSession({ id: 'first', startedAt: 1000, source: 'streamerbot', platforms: ['twitch'] });
  settings.userName = null;
  app = Fastify();
  await recordRoutes(app, { recording: () => ({ reader, status: () => db.status() }), store: store() });
});
afterEach(async () => { await app.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });

describe("the user's lines carry the name they asked to be called", () => {
  it('a session history names the user by their chosen name, and the companion line keeps its persona', async () => {
    settings.userName = 'Sam';
    said();
    expect((await lines()).map((r) => [r.kind, r.who])).toEqual([['mic', 'Sam'], ['reply', 'rudeus']]);
  });

  it('is read on every request: an old row reads under the name chosen later, and the saved row is never rewritten', async () => {
    said();
    expect((await lines())[0]!.who).toBe(STREAMER_NAME);
    const saved = db.db.all("SELECT persona_id, text, data FROM entries WHERE kind = 'mic'");
    settings.userName = 'Sam';
    expect((await lines())[0]!.who).toBe('Sam');
    expect(db.db.all("SELECT persona_id, text, data FROM entries WHERE kind = 'mic'")).toEqual(saved);
  });

  it('the live refresh names the user the same way', async () => {
    settings.userName = 'Sam';
    said();
    const rows = (await app.inject('/api/record/since?after=0')).json().rows as RecordLine[];
    expect(rows.find((r) => r.kind === 'mic')!.who).toBe('Sam');
  });

  it('the name is the settings\' own cleaned one: no line break or markup rides it, and an empty one is none', () => {
    settings.userName = '  Ru\ndy  ';
    expect(store().userName!()).toBe('Ru dy');
    for (const none of ['', '   ', 42, undefined]) { settings.userName = none; expect(store().userName!()).toBeNull(); }
  });

  it('without a name, or with no store, a user line says Streamer as before', () => {
    said();
    const mic = reader.sessionEntries(reader.sessionsPage({})[0]!.id, {}).find((e) => e.kind === 'mic')!;
    expect(recordLine(mic, false).who).toBe(STREAMER_NAME);
    expect(recordLine(mic, false, null).who).toBe(STREAMER_NAME);
    expect(recordLine(mic, false, 'Sam').who).toBe('Sam');
  });

  it('a stream page written with the name names the user that way', async () => {
    said();
    const root = join(dir, 'Nakama');
    mkdirSync(root, { recursive: true });
    const index = reader.sessionsPage({})[0]!.index;
    const written = await writeStreamPage({ reader, root, sessionIndex: index, now: () => new Date(2026, 11, 10), userName: 'Sam' });
    const text = readFileSync(written!.path, 'utf8');
    expect(text).toContain('**Sam** (mic)');
    expect(text).toContain('**rudeus** (companion reply)');
    expect(text).not.toContain(`**${STREAMER_NAME}**`);
  });

  it('the daemon writes the stream page with the chosen name (a source pin: index.ts has no boot harness)', () => {
    const index = readFileSync(fileURLToPath(new URL('../../index.ts', import.meta.url)), 'utf8');
    expect(index).toMatch(/import \{[^}]*\bnormalizeUserName\b[^}]*\} from '\.\/settings\/facts\.js';/);
    const call = index.slice(index.indexOf('writeStreamPage({'));
    expect(call.slice(0, call.indexOf('})'))).toContain('userName: normalizeUserName(settingsStore.get().userName)');
  });
});
