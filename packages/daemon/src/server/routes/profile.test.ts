/** GET /api/profile serves the three facts beside the profile and the modules. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { profileRoutes } from './profile.js';
import { SettingsStore } from '../../settings/store.js';
import { defaultSettings } from '../../settings/defaults.js';
import { ModuleRegistry } from '../../settings/moduleRegistry.js';
import { registerProfileModules } from '../../settings/profileModules.js';
import { ProfileService } from '../../settings/profileService.js';
import type { NakamaSettings } from '../../settings/types.js';
import { EventBus } from '../../core/eventBus.js';

let dir: string, app: FastifyInstance;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-a2-profile-')); app = Fastify(); });
afterEach(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });

async function serve(settings: Partial<NakamaSettings>): Promise<void> {
  const store = new SettingsStore({ ...defaultSettings(), dataDir: dir, ...settings } as NakamaSettings);
  const modules = new ModuleRegistry();
  registerProfileModules(modules, { streamerBot: { start: vi.fn(), stop: vi.fn() }, companionBrain: { start: vi.fn(), stop: vi.fn() }, desktopPresenter: { start: vi.fn(), stop: vi.fn() } });
  const service = new ProfileService({ settings: store, modules, bus: new EventBus() });
  await service.boot();
  await profileRoutes(app, { profile: service });
}

it("serves the legacy streamer's facts: set up, streaming, drawn in the OBS scene", async () => {
  await serve({ profile: 'streamer' });
  const body = (await app.inject('/api/profile')).json();
  expect(body.facts).toEqual({ streamerSetUp: true, streamingNow: true, streamDrawIn: 'obs-scene' });
  expect(body.profile).toBe('streamer');
});

it("serves a non-streamer's facts: not set up, not streaming", async () => {
  await serve({ profile: 'desktop', onboarding: { completedAt: '2026-12-01T00:00:00.000Z' } });
  const body = (await app.inject('/api/profile')).json();
  expect(body.facts).toMatchObject({ streamerSetUp: false, streamingNow: false });
  expect(body.modules.find((m: { id: string }) => m.id === 'streamer-bot').state).toBe('stopped');
});

it('a switch moves the served facts with it', async () => {
  await serve({ profile: 'streamer' });
  const res = await app.inject({ method: 'PUT', url: '/api/profile', payload: { profile: 'desktop' } });
  expect(res.json().facts).toMatchObject({ streamerSetUp: true, streamingNow: false });
});
