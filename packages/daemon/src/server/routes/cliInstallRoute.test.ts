/** Choosing which install of a CLI Nakama runs: one of the detected ones, else PATH order. Codex has no pick: it shows
 *  and runs its newest copy. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const path = vi.hoisted(() => ({ preferInstall: vi.fn() }));
vi.mock('../../cli/path.js', () => ({ preferInstall: path.preferInstall, resolveAllPaths: async () => [], resolvePath: async () => null, retainedInstall: async () => null }));

import { cliRoutes } from './cli.js';
import { SettingsStore } from '../../settings/store.js';
import { defaultSettings } from '../../settings/defaults.js';
import { CompanionCliDetector } from '../../cli/companion.js';
import { ownCliChoice, shownBrain } from '@nakama/contracts/cli';

const FRESH = '/fresh/claude', STALE = '/stale/claude';
const OLD_CODEX = '/npm/codex', NEW_CODEX = '/programs/codex';
let dir: string, app: FastifyInstance, settings: SettingsStore, swap: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  vi.clearAllMocks();
  dir = await mkdtemp(join(tmpdir(), 'nakama-cli-install-'));
  settings = new SettingsStore({ ...defaultSettings(), dataDir: dir });
  const detector = new CompanionCliDetector({
    resolveAll: async c => (c === 'claude' ? [FRESH, STALE] : c === 'codex' ? [OLD_CODEX, NEW_CODEX] : []),
    probe: async (_c, p) => ({ [FRESH]: '2.1.0 (Claude Code)', [STALE]: '1.0.0 (Claude Code)',
      [OLD_CODEX]: 'codex-cli 0.172.0', [NEW_CODEX]: 'codex-cli 0.175.0' } as Record<string, string>)[p] ?? null,
    loginSeen: async () => false, preferred: id => settings.get().cliInstalls?.[id],
    searchPath: async () => 'shell',
  });
  swap = vi.fn(async () => ({ relaunched: [], refused: [], checking: null }));
  app = Fastify();
  await cliRoutes(app, { companion: { detector, settings, swap } });
});
afterEach(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });

const put = (payload: unknown) => app.inject({ method: 'PUT', url: '/api/cli/companion/install', payload: payload as object });
type Shown = { version: string; resolvedPath: string; installs: Array<{ path: string; version: string; selected: boolean }> };
const of = (id: string) => (body: { clis: Array<{ id: string }> }) => body.clis.find(c => c.id === id) as unknown as Shown;
const claude = of('claude'), codex = of('codex');

it('shows every install with its path and version, the PATH-first one selected, and where the PATH came from', async () => {
  const body = (await app.inject({ method: 'POST', url: '/api/cli/companion' })).json();
  expect(body.pathSource).toBe('shell');
  expect(claude(body).installs).toEqual([
    { path: FRESH, version: '2.1.0 (Claude Code)', selected: true },
    { path: STALE, version: '1.0.0 (Claude Code)', selected: false },
  ]);
});

it('Codex is shown as ONE install, the newest, with the version it reported, though an older one is first on PATH', async () => {
  const body = (await app.inject({ method: 'POST', url: '/api/cli/companion' })).json();
  expect(codex(body).installs).toEqual([{ path: NEW_CODEX, version: 'codex-cli 0.175.0', selected: true }]);
  expect(codex(body)).toMatchObject({ resolvedPath: NEW_CODEX, version: 'codex-cli 0.175.0' });
});

it('refuses a Codex pick, saves nothing, and a Codex pick saved before stays in settings, unread', async () => {
  await settings.chooseCliInstall('codex', OLD_CODEX);
  const before = structuredClone(settings.get().cliInstalls);
  const response = await put({ cli: 'codex', path: OLD_CODEX });
  expect(response.statusCode).toBe(400);
  expect(response.json().error).toBe('newest_only');
  expect((await put({ cli: 'codex', path: null })).statusCode).toBe(400);
  expect(settings.get().cliInstalls).toEqual(before);
  expect(path.preferInstall).not.toHaveBeenCalled(); expect(swap).not.toHaveBeenCalled();
  // The saved pick is ignored: detection still shows the newest copy.
  expect(codex((await app.inject({ method: 'POST', url: '/api/cli/companion' })).json()).resolvedPath).toBe(NEW_CODEX);
});

it('the user chooses another detected install, it is saved, and the running companion follows', async () => {
  const response = await put({ cli: 'claude', path: STALE });
  expect(response.statusCode).toBe(200);
  expect(claude(response.json())).toMatchObject({ version: '1.0.0 (Claude Code)', resolvedPath: STALE });
  expect(claude(response.json()).installs.map(i => i.selected)).toEqual([false, true]);
  expect(settings.get().cliInstalls).toEqual({ claude: STALE });
  expect(path.preferInstall).toHaveBeenCalledWith('claude', STALE);
  expect(swap).toHaveBeenCalledWith({ wakeCompanion: false });
  // null returns to what the user's PATH runs first.
  expect(claude((await put({ cli: 'claude', path: null })).json()).resolvedPath).toBe(FRESH);
  expect(settings.get().cliInstalls).toEqual({});
  expect(path.preferInstall).toHaveBeenLastCalledWith('claude', null);
});

it('refuses a path that was not detected, and an unknown CLI, without saving', async () => {
  expect((await put({ cli: 'claude', path: '/anywhere/evil.exe' })).statusCode).toBe(400);
  expect((await put({ cli: 'nope', path: FRESH })).statusCode).toBe(400);
  expect(settings.get().cliInstalls).toBeUndefined();
  expect(path.preferInstall).not.toHaveBeenCalled(); expect(swap).not.toHaveBeenCalled();
});

it('the generic settings PUT can never choose an install', async () => {
  await settings.update({ cliInstalls: { codex: '/anywhere/evil.exe' } } as never);
  expect(settings.get().cliInstalls).toBeUndefined();
});

it('the shown brain: the saved Settings choice, else the persona\'s own CLI with the model and effort its args name', () => {
  const saved = { cli: 'claude' as const, model: 'fable', effort: 'high' };
  expect(shownBrain(saved, { command: 'codex', args: [] })).toEqual({ choice: saved, source: 'settings' });
  expect(shownBrain(null, { command: 'claude', args: [] })).toEqual({ choice: { cli: 'claude', model: null, effort: null }, source: 'own-cli' });
  expect(ownCliChoice({ command: 'C:\\bin\\claude.exe', args: ['--model=opus', '--effort', 'high'] })).toEqual({ cli: 'claude', model: 'opus', effort: 'high' });
  expect(ownCliChoice({ command: 'codex', args: ['-c', 'hooks.x=1', '-m', 'gpt-6-astra', '-c', 'model_reasoning_effort=low', '--', '-m', 'ignored'] }))
    .toEqual({ cli: 'codex', model: 'gpt-6-astra', effort: 'low' });
  expect(shownBrain(undefined, { command: 'my-own-tool', args: [] })).toBeUndefined();
  expect(shownBrain(undefined, undefined)).toBeUndefined();
});
