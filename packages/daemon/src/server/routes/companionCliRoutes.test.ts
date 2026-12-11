/** The companion-CLI picker's daemon surface: detected CLIs, a token-free re-detect, and a
 *  choice that is saved only when it is usable. Fakes only: Fastify inject, a temp settings dir. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cliRoutes } from './cli.js';
import { SettingsStore } from '../../settings/store.js';
import { defaultSettings } from '../../settings/defaults.js';
import { CompanionCliDetector } from '../../cli/companion.js';
import { ConversationCatalog } from '../../cli/conversationCatalog.js';

let resolved: boolean;
let dir: string, app: FastifyInstance, settings: SettingsStore, probe: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nakama-companion-cli-'));
  settings = new SettingsStore({ ...defaultSettings(), dataDir: dir });
  resolved = true;
  probe = vi.fn(async (command: string) => (command === 'claude' ? '2.1.300 (Claude Code)' : null));
  const detector = new CompanionCliDetector({ resolve: async c => resolved && c === 'claude' ? '/test/claude' : null, probe, loginSeen: async () => false });
  app = Fastify();
  await cliRoutes(app, { companion: { detector, settings } });
});
afterEach(async () => { vi.unstubAllEnvs(); await app.close(); await rm(dir, { recursive: true, force: true }); });

it('wires catalog discovery through the existing production companion dependency without saving a choice', async () => {
  vi.stubEnv('CODEX_HOME', dir);
  await writeFile(join(dir, 'models_cache.json'), JSON.stringify({ models: [{ visibility: 'list', slug: 'fixture',
    default_reasoning_level: 'high', supported_reasoning_levels: [{ effort: 'high' }] }] }));
  const response = await app.inject('/api/cli/conversation');
  expect(response.statusCode).toBe(200);
  expect(response.json().providers.find((p: { id: string }) => p.id === 'codex').models[0].model).toBe('fixture');
  expect(response.json().providers.find((p: { id: string }) => p.id === 'codex').available).toBe(false);
  expect(settings.get().companionCli).toBeUndefined();
});

it('lists every supported CLI with what detection found, and no choice yet', async () => {
  const body = (await app.inject('/api/cli/companion')).json();
  expect(body.choice).toBeNull();
  expect(body.clis.filter((c: { installed: boolean }) => c.installed).map((c: { id: string }) => c.id)).toEqual(['claude']);
});

it('re-detects on demand through the version probe only', async () => {
  await app.inject('/api/cli/companion');
  probe.mockClear();
  const res = await app.inject({ method: 'POST', url: '/api/cli/companion/detect' });
  expect(res.statusCode).toBe(200);
  expect(probe).toHaveBeenCalledTimes(1);
});

it('refreshes through the Agent contract path and identifies the selected installation', async () => {
  const res = await app.inject({ method: 'POST', url: '/api/cli/companion' });
  expect(res.statusCode).toBe(200);
  expect(res.json().clis.find((c: { id: string }) => c.id === 'claude')).toMatchObject({ installed: true, versionStatus: 'known' });
  expect(res.json().clis.find((c: { id: string }) => c.id === 'claude').resolvedPath).toBe('/test/claude');
});

it('serves model-dependent conversation options without changing the audience choice', async () => {
  const detector = new CompanionCliDetector({ resolve: async () => '/test/codex', probe: async () => 'codex-cli 0.164.0', loginSeen: async () => false });
  const conversation = new ConversationCatalog(detector, async () => [{ model: 'new', displayName: 'New', defaultReasoningEffort: 'ultra', supportedReasoningEfforts: [{ reasoningEffort: 'ultra' }, { reasoningEffort: 'low' }] }]);
  const isolated = Fastify();
  try {
    await cliRoutes(isolated, { conversation });
    const response = await isolated.inject('/api/cli/conversation');
    expect(response.statusCode).toBe(200);
    expect(response.json().defaultConfig).toEqual({ provider: 'codex', model: 'new', effort: 'low' });
    expect(settings.get().companionCli).toBeUndefined();
  } finally { await isolated.close(); }
});

it('saves Sonnet for the next persona session', async () => {
  const res = await app.inject({ method: 'PUT', url: '/api/cli/companion', payload: { cli: 'claude', model: 'sonnet', effort: 'low' } });
  expect(res.statusCode).toBe(200);
  expect(res.json().choice).toEqual({ cli: 'claude', model: 'sonnet', effort: 'low' });
  expect(res.json().launch).toEqual({ command: 'claude', args: ['--model', 'sonnet', '--effort', 'low'] });
  expect(settings.get().companionCli).toEqual({ cli: 'claude', model: 'sonnet', effort: 'low' });
  expect(JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8')).companionCli.model).toBe('sonnet');
});

it('refuses an undetected CLI and says why, saving nothing', async () => {
  const res = await app.inject({ method: 'PUT', url: '/api/cli/companion', payload: { cli: 'codex', model: null, effort: null } });
  expect(res.statusCode).toBe(400);
  expect(res.json().message).toContain('not detected');
  expect(settings.get().companionCli).toBeUndefined();
});

it('keeps the choice out of the generic settings patch', async () => {
  await settings.update({ companionCli: { cli: 'claude', model: 'opus', effort: null } } as never);
  expect(settings.get().companionCli).toBeUndefined();
});

it('a fresh install is a first run with no refusal while Claude Code is detected', async () => {
  const body = (await app.inject('/api/cli/companion')).json();
  expect(body.firstRun).toBe(true);
  expect(body.refusal).toBeNull();
});

it('saving a choice ends the first run', async () => {
  const res = await app.inject({ method: 'PUT', url: '/api/cli/companion', payload: { cli: 'claude', model: 'sonnet', effort: 'low' } });
  expect(res.json().firstRun).toBe(false);
});

it('an install that already proved a CLI is not a first run', async () => {
  await settings.proveCli('claude', '2.1.300 (Claude Code)', () => true);
  expect((await app.inject('/api/cli/companion')).json().firstRun).toBe(false);
});

it('with nothing detected the snapshot carries the plain refusal', async () => {
  resolved = false;
  probe.mockResolvedValue(null);
  const body = (await app.inject({ method: 'POST', url: '/api/cli/companion/detect' })).json();
  expect(body.refusal).toMatchObject({ code: 'none_detected' });
  expect(body.refusal.message).toMatch(/No supported AI CLI was found/);
});

it('a saved switch swaps the running brain at once and starts its self-check (no restart)', async () => {
  const swap = vi.fn(async () => ({ relaunched: ['dragon'], refused: [], checking: 'dragon' }));
  const detector = new CompanionCliDetector({ resolve: async c => c === 'grok' ? '/test/grok' : null, probe: async (c: string) => (c === 'grok' ? 'grok 1.0.60 (abc) [stable]' : null), loginSeen: async () => true });
  const live = Fastify();
  await cliRoutes(live, { companion: { detector, settings, swap } });
  const res = await live.inject({ method: 'PUT', url: '/api/cli/companion', payload: { cli: 'grok', model: 'grok-4.7-build-fast', effort: 'low' } });
  await live.close();
  expect(res.statusCode).toBe(200);
  expect(swap).toHaveBeenCalledTimes(1);
  expect(res.json().swap).toEqual({ relaunched: ['dragon'], refused: [], checking: 'dragon' });
  expect(res.json().launch).toEqual({ command: 'grok', args: ['-m', 'grok-4.7-build-fast', '--reasoning-effort', 'low'] });
});

it('a refused choice swaps nothing', async () => {
  const swap = vi.fn();
  const live = Fastify();
  await cliRoutes(live, { companion: { detector: new CompanionCliDetector({ resolve: async () => null, probe: async () => null }), settings, swap } });
  const res = await live.inject({ method: 'PUT', url: '/api/cli/companion', payload: { cli: 'grok', model: null, effort: null } });
  await live.close();
  expect(res.statusCode).toBe(400);
  expect(swap).not.toHaveBeenCalled();
});

it('the first save of a first run wakes the companion; a later switch does not', async () => {
  const swap = vi.fn(async () => ({ relaunched: [], refused: [], checking: null }));
  const live = Fastify();
  await cliRoutes(live, { companion: { detector: new CompanionCliDetector({ resolve: async c => c === 'claude' ? '/test/claude' : null, probe: async (c: string) => (c === 'claude' ? '2.1.300' : null) }), settings, swap } });
  await live.inject({ method: 'PUT', url: '/api/cli/companion', payload: { cli: 'claude', model: null, effort: null } });
  await live.inject({ method: 'PUT', url: '/api/cli/companion', payload: { cli: 'claude', model: 'sonnet', effort: null } });
  await live.close();
  expect(swap.mock.calls).toEqual([[{ wakeCompanion: true }], [{ wakeCompanion: false }]]);
});
