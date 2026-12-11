/**
 * Nakama ships no starter persona: "we won't even have a starter persona". A fresh home gets an
 * empty personas folder and nothing in it, at every start; the user's first persona is the one the first run makes.
 * An existing install that already holds a persona keeps it byte for byte across a start: the daemon's boot steps for
 * personas (`ensureFolder`, then `migrateRetiredVoices`, `index.ts`) never delete, rename, re-seed or rewrite it.
 * The boot itself reads no seed folder: no `NAKAMA_SEEDS_DIR`, no `seedsDir`, no `ensureSeeded`, in the daemon, the
 * shell's sidecar or the payload list.
 */
import { afterEach, expect, it } from 'vitest';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PersonaStore } from './store.js';
import { migrateRetiredVoices } from './retiredVoice.js';
import { FIXTURE_PERSONA } from '../testSupport/fixturePersona.js';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const COOLDOWNS = { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 20 };
const dirs: string[] = [];
afterEach(async () => { for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true }); });

async function home(): Promise<{ personasDir: string; store: PersonaStore }> {
  const root = await mkdtemp(join(tmpdir(), 'nakama-no-starter-')); dirs.push(root);
  const personasDir = join(root, 'personas');
  return { personasDir, store: new PersonaStore({ personasDir, defaults: () => ({ cooldowns: COOLDOWNS }) }) };
}

/** The daemon's boot steps for personas, in its order (`index.ts`); the voice catalog is never needed here. */
async function start(store: PersonaStore): Promise<void> {
  await store.ensureFolder();
  await migrateRetiredVoices({ store, catalog: async () => ({ voices: [{ id: 'azelma' }] }), log: () => undefined });
}

it('a fresh home seeds no persona: the folder is made and stays empty, start after start', async () => {
  const { personasDir, store } = await home();
  await start(store);
  expect(await readdir(personasDir)).toEqual([]);
  await start(store);
  expect(await readdir(personasDir)).toEqual([]);
  expect(await store.list()).toEqual([]);
});

it("an existing install's persona is left untouched across a start: config and memory byte for byte, nothing added", async () => {
  const { personasDir, store } = await home();
  const own = join(personasDir, FIXTURE_PERSONA.id);
  await mkdir(own, { recursive: true });
  const config = JSON.stringify({ id: FIXTURE_PERSONA.id, name: FIXTURE_PERSONA.name, displayName: FIXTURE_PERSONA.displayName, enabled: true, avatar: { voice: { voiceId: 'marius' } } }, null, 2);
  await writeFile(join(own, 'config.json'), config);
  await writeFile(join(own, 'memory.md'), '# what I remember\n- the user likes tea\n');
  await writeFile(join(own, 'CLAUDE.md'), 'My own notes, with my own reply format.\n');

  await start(store);
  await start(store);

  expect(await readdir(personasDir)).toEqual([FIXTURE_PERSONA.id]);
  expect((await readdir(own)).sort()).toEqual(['CLAUDE.md', 'config.json', 'memory.md']);
  expect(await readFile(join(own, 'config.json'), 'utf8')).toBe(config);
  expect(await readFile(join(own, 'memory.md'), 'utf8')).toBe('# what I remember\n- the user likes tea\n');
  expect(await readFile(join(own, 'CLAUDE.md'), 'utf8')).toBe('My own notes, with my own reply format.\n');
});

it('nothing reads a seed folder: the daemon boot, the shell sidecar and the payload list name none', async () => {
  const index = await readFile(join(REPO, 'packages/daemon/src/index.ts'), 'utf8');
  const store = await readFile(join(REPO, 'packages/daemon/src/personas/store.ts'), 'utf8');
  const sidecar = await readFile(join(REPO, 'src-tauri/src/sidecar.rs'), 'utf8');
  const bundle = await readFile(join(REPO, 'scripts/build/bundle-daemon.mjs'), 'utf8');
  for (const source of [index, store, sidecar, bundle]) expect(source).not.toMatch(/NAKAMA_SEEDS_DIR|seedsDir|ensureSeeded/);
  expect(bundle).not.toMatch(/ls-files[^\n]*'personas'/);
  await expect(readdir(join(REPO, 'personas'))).rejects.toMatchObject({ code: 'ENOENT' });
});
