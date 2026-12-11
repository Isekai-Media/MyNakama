/**
 * The first-run hold, through the real server's composition (`buildServer`): a desktop folder that never ran the first
 * run serves its presenter held, and finishing the first run releases it in the same request, because `http.ts` hands
 * the profile service to the onboarding routes.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { MODULE_IDS, type HeldModuleStatus, type ProfileSnapshotV2 } from '@nakama/contracts/modules';
import { buildServer, type HttpServerOptions } from './http.js';
import { EventBus } from '../core/eventBus.js';
import { AlertRing } from '../stream/alerts/ring.js';
import { ChatStore } from '../stream/chat/store.js';
import { PersonaStore } from '../personas/store.js';
import { SettingsStore } from '../settings/store.js';
import { defaultSettings } from '../settings/defaults.js';
import { ModuleRegistry } from '../settings/moduleRegistry.js';
import { registerProfileModules } from '../settings/profileModules.js';
import { ProfileService } from '../settings/profileService.js';

vi.mock('../cli/pty/client.js', () => ({ spawnPtyProcess: () => { throw Error('No CLI in HTTP tests'); } }));

const HEADERS = { host: '127.0.0.1:3749', 'content-type': 'application/json' };
let app: FastifyInstance;
let root: string;
let ring: AlertRing;
let presenterStart: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'nakama-hold-release-'));
  // Gap 1: the desktop profile saved, the first run never started or completed.
  const initial = { ...defaultSettings(), dataDir: root, port: 3749, profile: 'desktop' as const };
  const settings = new SettingsStore(initial);
  const personas = new PersonaStore({ personasDir: join(root, 'personas'), defaults: () => ({ cooldowns: initial.defaultCooldowns }) });
  const bus = new EventBus();
  ring = new AlertRing(bus);
  presenterStart = vi.fn();
  const modules = new ModuleRegistry();
  registerProfileModules(modules, {
    streamerBot: { start: vi.fn(), stop: vi.fn() },
    companionBrain: { start: vi.fn(), stop: vi.fn() },
    desktopPresenter: { start: presenterStart, stop: vi.fn() },
  });
  const profile = new ProfileService({ settings, modules, bus });
  await profile.boot();
  app = await buildServer({
    host: '127.0.0.1', port: 3749, settings, personas, personasDir: join(root, 'personas'), bus,
    chat: new ChatStore({ sessionsDir: join(root, 'sessions') }),
    alertRing: ring, sbConnected: () => false, sbState: () => 'disconnected',
    platformsRead: {}, moderationGate: { handle: async () => ({ ok: false, reason: 'moderation_off' }) },
    manager: { applyConfigChange: async () => {}, save: async () => ({ updated: null, needsRestart: false }), snapshot: () => [], get: () => null },
    dispatcher: { getBotUsernames: () => [], setBotUsernames: () => {} }, applySbConnection: () => {}, beforeShutdown: () => {},
    avatarHub: { setAudioOutput: () => {} }, thoughtDirector: {}, conversation: {}, cliPool: {}, entitlement: {},
    streamDir: join(root, 'stream'), voiceService: { stop: async () => {} },
    profile,
  } as unknown as HttpServerOptions);
});

afterEach(async () => {
  await app?.close();
  ring?.stop();
  await rm(root, { recursive: true, force: true });
});

const presenter = (snap: ProfileSnapshotV2) => snap.modules.find((m) => m.id === MODULE_IDS.desktopPresenter) as HeldModuleStatus;

it('serves the presenter held until the first run completes, then releases it in the completing request', async () => {
  const before = (await app.inject({ url: '/api/profile', headers: HEADERS })).json() as ProfileSnapshotV2;
  expect(before.choices).toEqual([{ id: 'streamer', available: true }, { id: 'desktop', available: true }]);
  expect(presenter(before)).toMatchObject({ state: 'stopped', held: 'first-run' });
  expect((await app.inject({ url: '/api/onboarding', headers: HEADERS })).json().needed).toBe(true);

  const answers = { answers: [{ id: 'name', question: 'What should I call you?', answer: 'Mo', spoken: false }] };
  const done = await app.inject({ method: 'POST', url: '/api/onboarding/complete', headers: HEADERS, payload: answers });
  expect(done.statusCode).toBe(200);

  expect(presenterStart).toHaveBeenCalledTimes(1);
  const after = (await app.inject({ url: '/api/profile', headers: HEADERS })).json() as ProfileSnapshotV2;
  expect(presenter(after).state).toBe('running');
  expect(presenter(after)).not.toHaveProperty('held');
});
