/**
 * The installed companions and the one in use: listed, chosen by id, persisted in settings. Since port S10, Part A,
 * the list is the manifest v2 companions of `companions/index.json` and nothing else: no prop folder is read, so the
 * old package (`props/d3/`) is not listed, has no page and cannot be chosen, and a settings file that still holds its
 * id gets the default.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { speciesRoutes, type SpeciesRouteDeps } from './species.js';
import { SettingsStore } from '../../settings/store.js';
import { defaultSettings } from '../../settings/defaults.js';
import { loadSettings } from '../../settings/load.js';
import { EventBus } from '../../core/eventBus.js';
import type { DaemonEvent } from '../../core/events.js';
import { SPELLBOOK_CHAPTERS, SPELLBOOK_ROUTE } from '@nakama/contracts/spellbook';

const FOX_DIR = 'companions/ground-quadruped/fox';
const DRAGON_DIR = 'companions/winged-quadruped/dragon';
const OTTER_DIR = 'companions/ground-quadruped/otter';
const foxManifest = {
  manifest: 2, id: 'fox', name: 'Fox', kind: 'fox', family: 'ground-quadruped',
  model: { file: 'model/darkfox-lean.glb' }, scale: { length: 0.539 }, base: 'stand',
  clips: [{ name: 'stand', kind: 'posture', loop: true }, { name: 'wake', kind: 'transition', loop: false }, { name: 'jump', kind: 'move', loop: false }],
};
const dragonManifest = { manifest: 2, id: 'dragon', name: 'Dragon', kind: 'dragon', family: 'winged-quadruped', model: { file: 'model/dragon.glb' }, clips: [] };
const otterManifest = { manifest: 2, id: 'otter', name: 'An otter', family: 'ground-quadruped', model: { file: 'model/otter.glb' } };
const SIZES: Record<string, number> = { [`${FOX_DIR}/model/darkfox-lean.glb`]: 843_188, [`${DRAGON_DIR}/model/dragon.glb`]: 2_211_508, [`${OTTER_DIR}/model/otter.glb`]: 512 };
const MANIFESTS: Record<string, unknown> = { [`${FOX_DIR}/companion.json`]: foxManifest, [`${DRAGON_DIR}/companion.json`]: dragonManifest, [`${OTTER_DIR}/companion.json`]: otterManifest };

/** An in-memory library holding the companions at these index paths, and nothing under `props/`. */
function library(...paths: string[]): NonNullable<SpeciesRouteDeps['files']> {
  return {
    json: async (rel: string) => (rel === 'companions/index.json' ? { companions: paths.map((path) => ({ name: path, path })) } : MANIFESTS[rel] ?? null),
    size: async (rel: string) => SIZES[rel] ?? null,
  };
}
const FOX = 'ground-quadruped/fox', DRAGON = 'winged-quadruped/dragon', OTTER = 'ground-quadruped/otter';

let dir: string, app: FastifyInstance, settings: SettingsStore, events: DaemonEvent[];
const apps: FastifyInstance[] = [];
/** A server over the given library, on the test's settings. */
async function served(files: NonNullable<SpeciesRouteDeps['files']>): Promise<FastifyInstance> {
  const bus = new EventBus();
  bus.subscribe((e) => events.push(e));
  const next = Fastify();
  apps.push(next);
  await speciesRoutes(next, { settings, bus, files });
  return next;
}
const ids = (body: { species: Array<{ id: string }> }): string[] => body.species.map((s) => s.id);

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nakama-species-'));
  settings = new SettingsStore({ ...defaultSettings(), dataDir: dir });
  events = [];
  app = await served(library(FOX, DRAGON, OTTER));
});
afterEach(async () => {
  for (const a of apps.splice(0)) await a.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

it('lists the installed companions by name, each marked manifest v2 with no prop folder', async () => {
  const body = (await app.inject('/api/species')).json();
  expect(body.species.map((s: { id: string; manifest?: number; propId: string }) => [s.id, s.manifest, s.propId])).toEqual([
    ['otter', 2, ''], ['dragon', 2, ''], ['fox', 2, ''],
  ]);
  expect(body.missing).toEqual([]);
});

it('with nothing chosen the companion is the fox, whatever else is installed; else the first listed', async () => {
  expect((await app.inject('/api/species')).json().chosen).toBe('fox');
  expect((await (await served(library(OTTER, FOX))).inject('/api/species')).json().chosen).toBe('fox');
  expect((await (await served(library(OTTER))).inject('/api/species')).json().chosen).toBe('otter');
  expect((await (await served(library())).inject('/api/species')).json()).toEqual({ species: [], chosen: null, missing: [] });
});

it('the old package is not read: a prop folder holding a companion is not listed, has no page and cannot be chosen', async () => {
  // What `http.ts` handed the routes before port S10: the prop list (the old D3's folder) and its missing-model check.
  const listProps = vi.fn(async () => [{ id: 'd3', name: 'd3', rel: 'props/d3/prop.glb', anchors: [], meta: { name: 'Baby dragon (D3)', category: 'companion', creature: { id: 'd3', card: 'creature.json' } } }]);
  const listMissing = vi.fn(async () => [{ propId: 'd3', name: 'Baby dragon (D3)' }]);
  const asked: string[] = [];
  const files = library(FOX, DRAGON);
  const old = Fastify();
  apps.push(old);
  await speciesRoutes(old, {
    settings, bus: new EventBus(), listProps, listMissing,
    files: { json: async (rel: string) => { asked.push(rel); return files.json(rel); }, size: async (rel: string) => { asked.push(rel); return files.size(rel); } },
  } as SpeciesRouteDeps);
  const body = (await old.inject('/api/species')).json();
  expect(ids(body)).toEqual(['dragon', 'fox']);
  expect(body.missing).toEqual([]);
  const page = await old.inject('/api/species/d3');
  expect(page.statusCode).toBe(404);
  expect(page.json().error).toBe('unknown_species');
  const put = await old.inject({ method: 'PUT', url: '/api/species', payload: { id: 'd3' } });
  expect(put.statusCode).toBe(400);
  expect(settings.get().companion?.species ?? null).toBeNull();
  expect(listProps).not.toHaveBeenCalled();
  expect(listMissing).not.toHaveBeenCalled();
  expect(asked.filter((rel) => !rel.startsWith('companions/'))).toEqual([]);
});

it.each(['d3', 'gone', 'dragon'])('a saved `%s` (no longer installed) resolves to the default: no error, a full list, the saved value left as it is', async (saved) => {
  await settings.chooseSpecies(saved);
  const res = await (await served(library(OTTER, FOX))).inject('/api/species');
  expect(res.statusCode).toBe(200);
  expect(res.json().chosen).toBe('fox');
  expect(ids(res.json())).toHaveLength(2);
  expect((await (await served(library(FOX))).inject('/api/species')).json().chosen).toBe('fox');
  // Reading never rewrites the choice; the next real choice replaces it.
  expect(JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8')).companion.species).toBe(saved);
  expect((await app.inject({ method: 'PUT', url: '/api/species', payload: { id: 'fox' } })).json().chosen).toBe('fox');
  expect(JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8')).companion.species).toBe('fox');
});

it('choosing one persists settings.companion.species and announces it; a choice wins over the default', async () => {
  const res = await app.inject({ method: 'PUT', url: '/api/species', payload: { id: 'otter' } });
  expect(res.statusCode).toBe(200);
  expect(res.json().chosen).toBe('otter');
  expect(settings.get().companion?.species).toBe('otter');
  expect(JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8')).companion.species).toBe('otter');
  expect(events.some((e) => e.type === 'companion.prefs')).toBe(true);
  expect((await app.inject('/api/species')).json().chosen).toBe('otter');
  // The same choice, read where that companion is not installed: the dragon stands in (V1, 2026-12-07: a taken-out companion falls back to the dragon).
  expect((await (await served(library(FOX, DRAGON))).inject('/api/species')).json().chosen).toBe('dragon');
});

it.each([{ id: 'gamma' }, { id: 7 }, {}])('refuses %j (not installed) and changes nothing', async (payload) => {
  const res = await app.inject({ method: 'PUT', url: '/api/species', payload });
  expect(res.statusCode).toBe(400);
  expect(res.json().error).toBe('unknown_species');
  expect(settings.get().companion?.species ?? null).toBeNull();
});

it("one companion's page: its model file and bytes, and its movements by kind", async () => {
  const res = await app.inject('/api/species/fox');
  expect(res.statusCode).toBe(200);
  const body = res.json();
  expect(body).toMatchObject({ id: 'fox', name: 'Fox', family: 'ground-quadruped', manifest: 2, defaultClip: 'stand' });
  expect(body.model).toMatchObject({ file: 'darkfox-lean.glb', bytes: 843_188, bodyLengthM: 0.539 });
  expect(body.movements.map((m: { name: string; kind: string }) => `${m.name}:${m.kind}`)).toEqual(['stand:stay', 'wake:change', 'jump:move']);
});

it('a companion with no clips, scale or base still has a page, honestly empty', async () => {
  const body = (await app.inject('/api/species/otter')).json();
  expect(body.movements).toEqual([]);
  expect(body.defaultClip).toBeNull();
  expect(body.model).toMatchObject({ file: 'otter.glb', bytes: 512, bodyLengthM: null });
});

it('a companion that is not installed has no page', async () => {
  const res = await app.inject('/api/species/gamma');
  expect(res.statusCode).toBe(404);
  expect(res.json().error).toBe('unknown_species');
});

it('a companion whose model file is missing is named, so a client can say why none is installed', async () => {
  const files = library(FOX);
  const bare = await served({ json: files.json, size: async () => null });
  expect((await bare.inject('/api/species')).json()).toEqual({ species: [], chosen: null, missing: [{ propId: 'ground-quadruped/fox', name: 'Fox' }] });
});

const SHIPPED_ROOT = fileURLToPath(new URL('../../../../../library', import.meta.url));

/** What the shipped library says it holds: each companion of `companions/index.json` with its own manifest's id, name,
 *  family, kind and clip count. The shipped tests compare against this, never a fixed count, so a new companion or a
 *  re-imported clip set never turns them red (these tests once pinned the old library). */
async function shippedManifests(): Promise<Array<{ id: string; name: string; family: string; kind?: string; clips: number; manifestRel: string }>> {
  const index = JSON.parse(await readFile(join(SHIPPED_ROOT, 'companions', 'index.json'), 'utf8')) as { companions: Array<{ path: string }> };
  return Promise.all(index.companions.map(async ({ path }) => {
    const manifestRel = `companions/${path}/companion.json`;
    const m = JSON.parse(await readFile(join(SHIPPED_ROOT, manifestRel), 'utf8')) as { id: string; name: string; family: string; kind?: string; clips?: unknown[] };
    return { id: m.id, name: m.name, family: m.family, ...(m.kind ? { kind: m.kind } : {}), clips: m.clips?.length ?? 0, manifestRel };
  }));
}

/** The shipped library (`library/`), read by the routes' own checked readers. `props/d3/` was archived by swap part 1; the dragon came back under its id in swap part 2. */
async function shipped(run: (real: FastifyInstance) => Promise<void>): Promise<void> {
  const before = process.env.NAKAMA_LIBRARY;
  process.env.NAKAMA_LIBRARY = SHIPPED_ROOT;
  const real = Fastify();
  try {
    await speciesRoutes(real, { settings, bus: new EventBus() });
    await run(real);
  } finally {
    await real.close();
    if (before === undefined) delete process.env.NAKAMA_LIBRARY; else process.env.NAKAMA_LIBRARY = before;
  }
}

it('with the library read by its own checked readers (no stand-in), the shipped Fox is listed, chosen and described', async () => {
  await shipped(async (real) => {
    const list = (await real.inject('/api/species')).json();
    expect(list.species.find((s: { id: string }) => s.id === 'fox')).toMatchObject({ name: 'Fox', family: 'ground-quadruped', manifest: 2, manifestRel: 'companions/ground-quadruped/fox/companion.json' });
    expect((await real.inject({ method: 'PUT', url: '/api/species', payload: { id: 'fox' } })).json().chosen).toBe('fox');
    const page = (await real.inject('/api/species/fox')).json();
    expect(page.model).toMatchObject({ file: 'fox-16k-q-colour.glb', bytes: 843_188 });
    // 128 since package 1.1.0 (swap part 2); `dance` since the re-import of port S7.
    expect(page.movements).toHaveLength(128);
    expect(page.movements.some((m: { name: string }) => m.name === 'dance')).toBe(true);
  });
});

it('the shipped library holds the two V1 companions, the dragon and the fox, and the fox is the companion while nothing is chosen', async () => {
  expect((await shippedManifests()).map((m) => m.id).sort()).toEqual(['dragon', 'fox']);
  await shipped(async (real) => {
    const list = (await real.inject('/api/species')).json();
    expect(list.missing).toEqual([]);
    expect(list.chosen).toBe('fox');
    expect((await real.inject('/api/species/dragon')).json().model).toMatchObject({ file: 'dragon-30k.glb', bytes: 2_211_508 });
    expect((await real.inject({ method: 'PUT', url: '/api/species', payload: { id: 'dragon' } })).json().chosen).toBe('dragon');
  });
});

it('the shipped library offers every companion its index names, each described by its own manifest, and not the old D3 (port S10, Part A; archived by swap part 1)', async () => {
  const manifests = await shippedManifests();
  // A floor the index cannot lower: the two V1 companions stay listed (the index losing one fails here).
  expect(manifests.map((m) => m.id)).toEqual(expect.arrayContaining(['fox', 'dragon']));
  expect(manifests.map((m) => m.id)).not.toContain('d3');
  await settings.chooseSpecies('d3');
  await shipped(async (real) => {
    const list = (await real.inject('/api/species')).json();
    expect(list.missing).toEqual([]);
    expect(ids(list).sort()).toEqual(manifests.map((m) => m.id).sort());
    for (const { clips: _clips, ...described } of manifests) {
      expect(list.species.find((s: { id: string }) => s.id === described.id)).toMatchObject(described);
    }
    expect(ids(list)).not.toContain('d3');
    expect(list.species.every((s: { manifest?: number }) => s.manifest === 2)).toBe(true);
    expect(list.chosen).toBe('fox');
    expect((await real.inject('/api/species/d3')).statusCode).toBe(404);
    expect((await real.inject({ method: 'PUT', url: '/api/species', payload: { id: 'd3' } })).statusCode).toBe(400);
  });
});

it("serves the selected companion's Spellbook, built on demand, and follows the choice; none installed is 404", async () => {
  const first = await app.inject(SPELLBOOK_ROUTE);
  expect(first.statusCode).toBe(200);
  expect(first.json().companion).toEqual({ id: 'fox', name: 'Fox' });
  expect(first.json().chapters.map((c: { id: string }) => c.id)).toEqual(SPELLBOOK_CHAPTERS.map((c) => c.id));
  expect((await app.inject({ method: 'PUT', url: '/api/species', payload: { id: 'otter' } })).statusCode).toBe(200);
  expect((await app.inject(SPELLBOOK_ROUTE)).json().companion.id).toBe('otter');
  const none = await (await served(library())).inject(SPELLBOOK_ROUTE);
  expect(none.statusCode).toBe(404);
  expect(none.json().error).toBe('no_companion');
});

it('the Spellbook is built with the connector locks in force at each read', async () => {
  let locks: Record<string, string> = { obs: 'OBS is not connected' };
  const next = Fastify();
  apps.push(next);
  await speciesRoutes(next, { settings, bus: new EventBus(), files: library(FOX), locks: () => locks });
  const obsPage = async () => (await next.inject(SPELLBOOK_ROUTE)).json().chapters.find((c: { id: string }) => c.id === 'app')
    .pages.find((p: { title: string }) => p.title === 'OBS');
  expect((await obsPage()).locked).toMatchObject({ connector: 'obs', why: 'OBS is not connected' });
  locks = {};
  expect((await obsPage()).locked).toBeUndefined();
  expect((await obsPage()).agent).toContain('SKILL look');
});

// A companion whose last load failed is never the one a start opens on.
it('a start after a failed load opens on the last companion that loaded; the saved pick on disk is not rewritten', async () => {
  await settings.chooseSpecies('fox');
  const saved = await readFile(join(dir, 'settings.json'), 'utf8');
  expect((await app.inject({ method: 'POST', url: '/api/species/load', payload: { id: 'dragon', ok: true } })).statusCode).toBe(200);
  const failed = await app.inject({ method: 'POST', url: '/api/species/load', payload: { id: 'fox', ok: false } });
  expect(failed.json()).toEqual({ lastGood: 'dragon', failed: 'fox', wayBack: 'dragon' });
  // This run keeps the companion it is on: the overlay offers the way back, nothing switches under the user.
  expect((await app.inject('/api/species')).json().chosen).toBe('fox');
  expect(await readFile(join(dir, 'settings.json'), 'utf8')).toBe(saved);
  // The next start: a store read from the same data dir (the loader writes its own one-time markers), a fresh route.
  settings = new SettingsStore(await loadSettings(dir));
  const loaded = await readFile(join(dir, 'settings.json'), 'utf8');
  const next = await served(library(FOX, DRAGON, OTTER));
  expect((await next.inject('/api/species')).json().chosen).toBe('dragon');
  expect((await next.inject('/api/species/load')).json()).toEqual({ lastGood: 'dragon', failed: 'fox', wayBack: 'otter' });
  expect((await next.inject(SPELLBOOK_ROUTE)).statusCode).toBe(200);
  expect(await readFile(join(dir, 'settings.json'), 'utf8')).toBe(loaded);
  expect(JSON.parse(loaded).companion.species).toBe('fox');
  // Picking again is the user's word: written, and the start's stand-in steps aside.
  expect((await next.inject({ method: 'PUT', url: '/api/species', payload: { id: 'fox' } })).json().chosen).toBe('fox');
});

it('a start after a failed load with no companion ever loaded opens on the dragon', async () => {
  await settings.chooseSpecies('fox');
  await app.inject({ method: 'POST', url: '/api/species/load', payload: { id: 'fox', ok: false } });
  settings = new SettingsStore(await loadSettings(dir));
  expect((await (await served(library(FOX, DRAGON, OTTER))).inject('/api/species')).json().chosen).toBe('dragon');
});

it('a load report names an installed companion and says ok or not; anything else is refused and writes nothing', async () => {
  for (const payload of [{ id: 'wolf', ok: true }, { id: 'fox' }, { id: 'fox', ok: 'yes' }, {}]) {
    expect((await app.inject({ method: 'POST', url: '/api/species/load', payload })).statusCode).toBe(400);
  }
  expect((await app.inject('/api/species/load')).json()).toEqual({ lastGood: null, failed: null, wayBack: 'dragon' });
});

it('with no data dir the routes still register and keep the load record in memory, never a file in the working folder (round 3, the F8 harness)', async () => {
  // A server built from a settings stub with no `dataDir` (localControl.test.ts's harness): the route must not throw.
  let inUse: string | null = 'fox';
  const stub = {
    get: () => ({ host: '127.0.0.1', port: 3737 }),
    companionInUse: () => inUse,
    startOn: (id: string) => { inUse = id; },
  };
  const strayFile = join(process.cwd(), 'companion-load.json');
  // F8's own stub has only `get`: the start check cannot run, so the saved pick stands, and the routes still register.
  const bare = Fastify();
  apps.push(bare);
  await expect(speciesRoutes(bare, { settings: { get: () => ({ host: '127.0.0.1', port: 3737 }) } as never, bus: new EventBus(), files: library(FOX, DRAGON, OTTER) })).resolves.toBeUndefined();
  expect(['/api/species', '/api/species/load'].every((url) => bare.hasRoute({ method: 'GET', url }))).toBe(true);
  expect(existsSync(strayFile)).toBe(false);
  for (const dataDir of [undefined, '']) {
    const next = Fastify();
    apps.push(next);
    stub.get = () => ({ host: '127.0.0.1', port: 3737, ...(dataDir === undefined ? {} : { dataDir }) });
    await speciesRoutes(next, { settings: stub as never, bus: new EventBus(), files: library(FOX, DRAGON, OTTER) });
    expect((await next.inject('/api/species')).statusCode).toBe(200);
    const failed = await next.inject({ method: 'POST', url: '/api/species/load', payload: { id: 'fox', ok: false } });
    expect(failed.statusCode).toBe(200);
    expect(failed.json()).toEqual({ lastGood: null, failed: 'fox', wayBack: 'dragon' });
    expect((await next.inject('/api/species/load')).json()).toEqual({ lastGood: null, failed: 'fox', wayBack: 'dragon' });
    expect(existsSync(strayFile)).toBe(false);
  }
});

