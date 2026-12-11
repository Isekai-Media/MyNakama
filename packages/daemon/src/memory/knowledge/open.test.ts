/** Opening the knowledge root at daemon start (the Nakama Knowledge Root contract): the setting resolved and
 *  re-validated each session, the marker written, .tmp swept, the one-time copy run once with one log line. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const log = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }));
vi.mock('../../core/logger.js', () => ({ logger: { ...log, child: () => log } }));
import { realpathSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openKnowledgeRoot } from './open.js';
import { MARKER_FILE, writeMarker, type RootContext } from './root.js';
import { currentKnowledgeRoot, setKnowledgeRootSource } from './current.js';
import { readStreamSummary, writeStreamSummary } from './open.js';
import { writeFirstMeeting } from '../../onboarding/firstMeeting.js';
import type { KnowledgeSetting } from '../../settings/types.js';
import { ViewerStore } from '../viewers/store.js';

let base: string;
beforeEach(async () => { base = realpathSync.native(await mkdtemp(join(tmpdir(), 'nakama-kopen-'))); for (const f of Object.values(log)) f.mockReset(); });
afterEach(async () => { setKnowledgeRootSource(null); await rm(base, { recursive: true, force: true }); });

const exists = (p: string) => stat(p).then(() => true, () => false);
function settingsOf(knowledge?: KnowledgeSetting) {
  let state = { knowledge };
  return { get: () => state as never, setKnowledge: vi.fn(async (k: KnowledgeSetting) => { state = { knowledge: k }; return state as never; }), now: () => state.knowledge };
}
const ctx = (dataDir = join(base, 'data')): RootContext => ({ platform: process.platform, env: {}, homedir: join(base, 'home'), installDir: join(base, 'install'), dataDir, documentsDir: async () => join(base, 'Docs'), driveKind: async () => 'fixed' });
/** The streamer's own app: only the standard data dir defaults to <Documents>/Nakama (rootOwner.test.ts). */
const STANDARD = () => join(base, 'home', '.nakama');

it('no setting: the default <Documents>/Nakama is created, marked, swept, migrated once, and becomes the session root', async () => {
  await mkdir(join(STANDARD(), 'memory'), { recursive: true });
  await writeFile(join(STANDARD(), 'memory', 'first-meeting.md'), '# The first meeting');
  const settings = settingsOf();
  const k = await openKnowledgeRoot({ settings: settings as never, dataDir: STANDARD(), ctx: ctx(STANDARD()) });
  const root = join(base, 'Docs', 'Nakama');
  expect(k.root()).toBe(root);
  expect(k.status()).toMatchObject({ valid: true, isDefault: true, fallback: false, configured: null });
  expect(await exists(join(root, MARKER_FILE))).toBe(true);
  // The notes live in the folder's memories/notes (the 2026-11-23 layout); the folder itself is still the root.
  const notes = join(root, 'memories', 'notes');
  expect(k.notes()).toBe(notes);
  expect(k.notebook()).toBe(join(root, 'memories', 'notebook'));
  expect(await readFile(join(notes, 'you', 'first-meeting.md'), 'utf8')).toContain('The first meeting');
  expect(await exists(join(root, 'you'))).toBe(false);
  expect(settings.now()).toMatchObject({ root: null, migratedAt: expect.any(String) });
  expect(currentKnowledgeRoot()).toBe(notes); // what a writer handed only the data dir writes under
  expect(log.info).toHaveBeenCalledWith(expect.objectContaining({ root, notes: 0, firstMeeting: 1 }), expect.stringMatching(/^knowledge migrated: /));
  // A second start does not migrate again.
  log.info.mockReset();
  await openKnowledgeRoot({ settings: settings as never, dataDir: STANDARD(), ctx: ctx(STANDARD()) });
  expect(log.info.mock.calls.some((c) => String(c[1]).startsWith('knowledge migrated'))).toBe(false);
});

// Existing folders migrate on first boot.
it('a folder from before the layout is moved into memories/ at start, said in one line, and the memory file stays beside it', async () => {
  const root = join(base, 'Docs', 'Nakama');
  for (const [rel, text] of [['people/sam.md', 'sam'], ['viewers/twitch/u1.md', 'u1'], ['notebook/about-user.md', 'likes tea'], ['Index.md', '# Memories'], ['nakama-memory.db', 'db']] as const) {
    await mkdir(join(root, rel, '..'), { recursive: true });
    await writeFile(join(root, rel), text);
  }
  await writeMarker(root); // it is a Nakama folder already: an earlier build made it
  const settings = settingsOf({ root: null, migratedAt: '2026-11-04T00:00:00.000Z' });
  const k = await openKnowledgeRoot({ settings: settings as never, dataDir: STANDARD(), ctx: ctx(STANDARD()) });
  expect(k.root()).toBe(root);
  expect(await readFile(join(k.notes(), 'people', 'sam.md'), 'utf8')).toBe('sam');
  expect(await readFile(join(k.notes(), 'viewers', 'twitch', 'u1.md'), 'utf8')).toBe('u1');
  expect(await readFile(join(k.notebook(), 'about-user.md'), 'utf8')).toBe('likes tea');
  expect(await readFile(join(root, 'nakama-memory.db'), 'utf8')).toBe('db');
  for (const gone of ['people', 'viewers', 'notebook', 'Index.md']) expect(await exists(join(root, gone)), gone).toBe(false);
  expect(log.info).toHaveBeenCalledWith(expect.objectContaining({ root, moved: 4, left: 0 }), expect.stringMatching(/^knowledge layout: 4 folders and files moved into memories\//));
  // The next start has nothing to move, and says nothing.
  log.info.mockReset();
  await openKnowledgeRoot({ settings: settings as never, dataDir: STANDARD(), ctx: ctx(STANDARD()) });
  expect(log.info.mock.calls.some((c) => String(c[1]).startsWith('knowledge layout'))).toBe(false);
});

it('a chosen root that is no longer valid falls back to the default for this session, said plainly', async () => {
  const settings = settingsOf({ root: join(base, 'unplugged-drive'), migratedAt: '2026-11-04T00:00:00.000Z' });
  const k = await openKnowledgeRoot({ settings: settings as never, dataDir: STANDARD(), ctx: ctx(STANDARD()) });
  expect(k.root()).toBe(join(base, 'Docs', 'Nakama'));
  expect(k.status()).toMatchObject({ valid: false, code: 'missing', fallback: true, configured: join(base, 'unplugged-drive') });
  expect(log.warn).toHaveBeenCalled();
});

it('the stream summary is a dated note under streams/, read back without its frontmatter; the legacy file is the fallback', async () => {
  const dir = join(base, 'streams');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'SUMMARY.md'), '# Stream Summary (rolling)\n\nold');
  expect(await readStreamSummary(dir)).toContain('old');
  await writeStreamSummary(dir, 'chat loved the cello', new Date('2026-11-04T20:00:00Z'));
  const text = await readStreamSummary(dir);
  expect(text).toContain('chat loved the cello');
  expect(text).not.toContain('source: data-cli');
  expect(await readFile(join(dir, '2026-11-04.md'), 'utf8')).toContain('type: stream');
});

it('with a session root, the first meeting is written under you/; without one, in the app-private place', async () => {
  const root = join(base, 'root');
  await mkdir(root);
  setKnowledgeRootSource(() => root);
  await writeFirstMeeting(join(base, 'data'), { profile: null, answers: [], at: new Date('2026-11-04T00:00:00Z') });
  expect(await exists(join(root, 'you', 'first-meeting.md'))).toBe(true);
  setKnowledgeRootSource(null);
  await writeFirstMeeting(join(base, 'data'), { profile: null, answers: [], at: new Date('2026-11-04T00:00:00Z') });
  expect(await exists(join(base, 'data', 'memory', 'first-meeting.md'))).toBe(true);
});

it('safe to land before the root is wired: the legacy folders keep SUMMARY.md and the old viewer file names (the platform is still the enum)', async () => {
  const legacy = join(base, 'data', 'stream');
  await writeStreamSummary(legacy, 'still read by today\u2019s reader', new Date('2026-11-04T20:00:00Z'));
  expect(await readFile(join(legacy, 'SUMMARY.md'), 'utf8')).toContain('still read by today');
  const viewersDir = join(base, 'data', 'viewers');
  const store = new ViewerStore({ viewersDir });
  await store.touch({ id: 'x', ts: Date.now(), platform: 'twitch', username: 'animefan42', userId: '152768710', displayName: 'AnimeFan42', message: 'hi' } as never);
  await store.touch({ id: 'y', ts: Date.now(), platform: '../../escape' as never, username: 'v', displayName: 'V', message: 'hi' } as never);
  expect(await exists(join(viewersDir, 'twitch', '152768710.md'))).toBe(true);
  expect(await exists(join(viewersDir, 'other', 'v.md'))).toBe(true);
});

