/**
 * A fresh install starts no persona (Nakama ships no starter persona, so there is no seed at all). A scratch run
 * once saw a repo seed start a CLI the moment a
 * brain was chosen in the first run: the brain step's swap (`server/routes/cli.ts`, `wakeCompanion` on a first run) asked
 * `relaunchEnabled` to wake the companion. The persona the user makes is the only one that runs, turned on at Meet. An
 * existing install keeps what it has. Real store, real brain switch; only the CLI process is faked.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PersonaConfig } from './types.js';

const h = vi.hoisted(() => ({ launches: [] as string[] }));
vi.mock('./module.js', () => ({
  PersonaModule: class {
    state = 'stopped';
    constructor(public deps: { persona: PersonaConfig }) {}
    get id() { return this.deps.persona.id; }
    get persona() { return this.deps.persona; }
    updateConfig(persona: PersonaConfig) { this.deps.persona = persona; }
    async start() { h.launches.push(this.id); this.state = 'running'; }
    async restart() { this.state = 'stopped'; await this.start(); }
    stop() { this.state = 'stopped'; }
    async stopAndWait() { this.stop(); }
  },
}));
import { PersonaManager } from './manager.js';
import { PersonaStore } from './store.js';
import { BrainSwitch } from '../cli/brainSwitch.js';
import { defaultPersonaId } from './activePersona.js';
import { FIXTURE_PERSONA } from '../testSupport/fixturePersona.js';

const dirs: string[] = [];
beforeEach(() => { h.launches = []; });
afterEach(async () => { for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true }); });

async function rig(personasDir?: string) {
  const root = await mkdtemp(join(tmpdir(), 'nakama-first-run-seed-')); dirs.push(root);
  const dir = personasDir ?? join(root, 'personas');
  const store = new PersonaStore({ personasDir: dir, defaults: () => ({ cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 20 } }) });
  const manager = new PersonaManager({ store, bus: {} as never, personasDir: dir, sessionsDir: join(root, 'sessions'), companionCli: () => ({ cli: 'codex', model: null, effort: null }) });
  const brain = new BrainSwitch({ relaunch: (wake) => manager.relaunchEnabled(wake), companionId: () => manager.companionId(), check: async () => undefined });
  return { root, dir, store, manager, brain };
}

/** The daemon's own boot order for personas: the folder, then every session starts Off (`index.ts`). */
async function boot(r: Awaited<ReturnType<typeof rig>>): Promise<void> {
  await r.store.ensureFolder();
  await r.manager.syncOnStartup();
}

it('a fresh install: no persona exists, and choosing a brain in the first run starts no CLI', async () => {
  const r = await rig();
  await boot(r);
  expect(await r.store.list()).toEqual([]);
  expect(h.launches).toEqual([]);

  const swap = await r.brain.swap({ wakeCompanion: true }); // the brain step on a first run (`server/routes/cli.ts`)

  expect(h.launches).toEqual([]);
  expect(swap.relaunched).toEqual([]);
  expect(swap.checking).toBeNull();
  expect(await r.store.list()).toEqual([]);
});

it('the end of the first run: the persona the user made is the only one running, and the default', async () => {
  const r = await rig();
  await boot(r);
  await r.brain.swap({ wakeCompanion: true });
  const made = await r.store.create({ name: 'Ember' } as never);
  expect(h.launches).toEqual([]); // nothing before Meet

  await r.manager.save(made.id, { enabled: true }); // Meet: `turnPersonaOn` (the UI's setEnabled → PATCH)

  expect(h.launches).toEqual([made.id]);
  expect((await r.store.list()).map((p) => p.id)).toEqual([made.id]);
  const personas = await r.store.list();
  expect(await defaultPersonaId({ stored: made.id, personas, personasDir: r.dir, active: made.id })).toBe(made.id);
  expect(await defaultPersonaId({ stored: null, personas, personasDir: r.dir, active: made.id })).toBe(made.id);
});

it("an existing install keeps what it has: a start changes none of its personas, keeps its default, and a brain switch relaunches its persona", async () => {
  const root = await mkdtemp(join(tmpdir(), 'nakama-existing-')); dirs.push(root);
  const personasDir = join(root, 'personas');
  const r = await rig(personasDir);
  await r.store.ensureFolder(); // the install, the first time round
  const own = await r.store.create({ name: FIXTURE_PERSONA.name } as never);
  const host = await r.store.create({ name: 'Host' } as never);
  await r.store.update(own.id, { enabled: true });
  const before = JSON.stringify(await r.store.list());

  await r.store.ensureFolder(); // a later boot
  expect(JSON.stringify(await r.store.list())).toBe(before);
  expect((await r.store.list()).map((p) => p.id).sort()).toEqual([host.id, own.id].sort());
  expect(await defaultPersonaId({ stored: own.id, personas: await r.store.list(), personasDir, active: null })).toBe(own.id);

  await r.manager.spawn(own.id); // the user turns their persona On
  h.launches = [];
  const swap = await r.brain.swap({ wakeCompanion: false }); // a Settings brain switch on a set-up install
  expect(swap.relaunched).toEqual([own.id]);
  expect(h.launches).toEqual([own.id]);
  expect((await r.store.read(host.id)).enabled).toBe(false);
});
