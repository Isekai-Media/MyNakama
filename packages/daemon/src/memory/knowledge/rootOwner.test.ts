/** A second daemon never writes into the streamer's knowledge root (a scratch daemon's
 *  refused root fell back onto the LIVE `Documents\Nakama`). The default root follows the data dir; the marker names its
 *  owning data dir; a root owned by another data dir is refused; a refusal falls back to the data dir's own default.
 *  Every folder here is under a temp base: no run touches a real Documents folder. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const log = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }));
vi.mock('../../core/logger.js', () => ({ logger: { ...log, child: () => log } }));
import { realpathSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openKnowledgeRoot } from './open.js';
import { setKnowledgeRootSource } from './current.js';
import { APP_PRIVATE_FOLDER, MARKER_FILE, defaultRoot, readMarker, validateRoot, writeMarker, type RootContext } from './root.js';
import type { KnowledgeSetting } from '../../settings/types.js';

let base: string;
beforeEach(async () => { base = realpathSync.native(await mkdtemp(join(tmpdir(), 'nakama-kowner-'))); for (const f of Object.values(log)) f.mockReset(); });
afterEach(async () => { setKnowledgeRootSource(null); await rm(base, { recursive: true, force: true }); });

const exists = (p: string) => stat(p).then(() => true, () => false);
const home = () => join(base, 'home');
const docs = () => join(base, 'Docs');
/** The streamer's own app: the standard data dir `<home>/.nakama`. */
const STANDARD = () => join(home(), '.nakama');
/** A dev or scratch daemon: any other data dir. */
const SCRATCH = (n = 1) => join(base, `scratch-${n}`);
const ctx = (dataDir: string): RootContext => ({ platform: process.platform, env: {}, homedir: home(), installDir: join(base, 'install'), dataDir, documentsDir: async () => docs(), driveKind: async () => 'fixed' });
function settingsOf(knowledge?: KnowledgeSetting) {
  let state = { knowledge };
  return { get: () => state as never, setKnowledge: vi.fn(async (k: KnowledgeSetting) => { state = { knowledge: k }; return state as never; }) };
}
const open = (dataDir: string, knowledge?: KnowledgeSetting) =>
  openKnowledgeRoot({ settings: settingsOf(knowledge ?? { root: null, migratedAt: '2026-11-04T00:00:00.000Z' }) as never, dataDir, ctx: ctx(dataDir) });

it('the default follows the data dir: the standard one keeps <Documents>/Nakama, any other gets <dataDir>/knowledge', async () => {
  expect(await defaultRoot(ctx(STANDARD()))).toBe(join(docs(), 'Nakama'));
  expect(await defaultRoot(ctx(SCRATCH()))).toBe(join(SCRATCH(), APP_PRIVATE_FOLDER));
  expect(APP_PRIVATE_FOLDER).toBe('knowledge');
});

it('a scratch daemon with no setting opens <dataDir>/knowledge and never creates the Documents folder', async () => {
  const k = await open(SCRATCH());
  expect(k.root()).toBe(join(SCRATCH(), 'knowledge'));
  expect(k.status()).toMatchObject({ valid: true, isDefault: true, fallback: false });
  expect(await exists(docs())).toBe(false);
});

it('a scratch daemon with a refused root opens <dataDir>/knowledge, says fallback and why, and never touches Documents', async () => {
  const k = await open(SCRATCH(), { root: join(base, 'gone'), migratedAt: '2026-11-04T00:00:00.000Z' });
  expect(k.root()).toBe(join(SCRATCH(), 'knowledge'));
  expect(k.status()).toMatchObject({ valid: false, fallback: true, code: 'missing', reason: expect.any(String) });
  expect(await exists(docs())).toBe(false);
});

it('the marker records its owning data dir', async () => {
  const k = await open(SCRATCH());
  expect(await readMarker(k.root())).toMatchObject({ version: 1, owner: expect.stringMatching(/scratch-1$/) });
});

it('a second data dir never opens a root the streamer\u2019s app owns: refused with a plain reason, its own default instead', async () => {
  const shared = join(base, 'shared');
  await mkdir(shared, { recursive: true });
  await open(STANDARD(), { root: shared, migratedAt: '2026-11-04T00:00:00.000Z' });
  expect((await readMarker(shared))?.owner).toMatch(/\.nakama$/);
  const before = await readFile(join(shared, MARKER_FILE), 'utf8');
  await writeFile(join(shared, 'note.md'), 'the first daemon’s note');
  await mkdir(join(shared, '.tmp'), { recursive: true });
  await writeFile(join(shared, '.tmp', 'scratch.txt'), 'the first daemon’s scratch');

  const check = await validateRoot(shared, ctx(SCRATCH(2)));
  expect((await validateRoot(shared, ctx(STANDARD()))).ok).toBe(true);
  expect(check).toMatchObject({ ok: false, code: 'owned_elsewhere' });
  expect(check.reason).toMatch(/another Nakama/);

  const k = await open(SCRATCH(2), { root: shared, migratedAt: '2026-11-04T00:00:00.000Z' });
  expect(k.root()).toBe(join(SCRATCH(2), 'knowledge'));
  expect(k.status()).toMatchObject({ fallback: true, code: 'owned_elsewhere' });
  expect(log.warn).toHaveBeenCalled();
  // The first daemon's root is untouched: its marker, its note, and its .tmp (no sweep).
  expect(await readFile(join(shared, MARKER_FILE), 'utf8')).toBe(before);
  expect(await readFile(join(shared, '.tmp', 'scratch.txt'), 'utf8')).toContain('scratch');
});

it('the streamer’s standard setup is unchanged: his unowned marker is accepted and its owner back-filled once', async () => {
  const root = join(docs(), 'Nakama');
  await mkdir(root, { recursive: true });
  await writeFile(join(root, MARKER_FILE), JSON.stringify({ version: 1, createdAt: '2026-11-04T06:37:10.072Z' }, null, 2));
  const k = await open(STANDARD());
  expect(k.root()).toBe(root);
  expect(k.status()).toMatchObject({ valid: true, fallback: false });
  const marker = await readMarker(root);
  expect(marker).toMatchObject({ version: 1, createdAt: '2026-11-04T06:37:10.072Z', owner: expect.stringMatching(/\.nakama$/) });
  const once = await readFile(join(root, MARKER_FILE), 'utf8');
  await open(STANDARD());
  expect(await readFile(join(root, MARKER_FILE), 'utf8')).toBe(once);
});

it('a scratch daemon pointed at an unowned folder uses it but never claims it (the streamer’s app claims his own)', async () => {
  const root = join(docs(), 'Nakama');
  await mkdir(root, { recursive: true });
  await writeMarker(root);
  const k = await open(SCRATCH(), { root, migratedAt: '2026-11-04T00:00:00.000Z' });
  expect(k.root()).toBe(root);
  expect((await readMarker(root))?.owner).toBeUndefined();
  await open(STANDARD());
  expect((await readMarker(root))?.owner).toMatch(/\.nakama$/);
});

it('the standard app refuses a Documents\\Nakama another data dir owns, and falls back to its own private folder', async () => {
  const root = join(docs(), 'Nakama');
  await mkdir(root, { recursive: true });
  await writeMarker(root, SCRATCH(7));
  const k = await open(STANDARD());
  expect(k.root()).toBe(join(STANDARD(), 'knowledge'));
  expect(k.status()).toMatchObject({ fallback: true, code: 'owned_elsewhere' });
});

it('<dataDir>/knowledge is the one folder inside the data dir a root may be; any other is still the app’s own', async () => {
  const own = join(SCRATCH(), 'knowledge');
  await mkdir(own, { recursive: true });
  expect((await validateRoot(own, ctx(SCRATCH()))).ok).toBe(true);
  const other = join(SCRATCH(), 'memory');
  await mkdir(other, { recursive: true });
  expect(await validateRoot(other, ctx(SCRATCH()))).toMatchObject({ ok: false, code: 'app_folder' });
});
