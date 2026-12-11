/** The profile's daemon surface: read it with every module's state, switch it live. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { profileRoutes } from './profile.js';
import { SettingsStore } from '../../settings/store.js';
import { defaultSettings } from '../../settings/defaults.js';
import { ModuleRegistry } from '../../settings/moduleRegistry.js';
import { registerProfileModules } from '../../settings/profileModules.js';
import { ProfileService } from '../../settings/profileService.js';
import { EventBus } from '../../core/eventBus.js';

let dir: string, app: FastifyInstance, settings: SettingsStore, sb: { start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> };

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nakama-profile-routes-'));
  settings = new SettingsStore({ ...defaultSettings(), dataDir: dir, profile: 'streamer' });
  sb = { start: vi.fn(), stop: vi.fn() };
  const modules = new ModuleRegistry();
  registerProfileModules(modules, { streamerBot: sb, companionBrain: { start: vi.fn(), stop: vi.fn() }, desktopPresenter: { start: vi.fn(), stop: vi.fn() } });
  const service = new ProfileService({ settings, modules, bus: new EventBus() });
  await service.boot();
  app = Fastify();
  await profileRoutes(app, { profile: service });
});
afterEach(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });

it('reports the profile, the choices and the modules', async () => {
  const body = (await app.inject('/api/profile')).json();
  expect(body.profile).toBe('streamer');
  expect(body.profiles).toEqual(['streamer', 'desktop']);
  expect(body.modules.find((m: { id: string }) => m.id === 'streamer-bot').state).toBe('running');
});

it('lists each choice with whether this build offers it: desktop is offered on this branch', async () => {
  expect((await app.inject('/api/profile')).json().choices).toEqual([{ id: 'streamer', available: true }, { id: 'desktop', available: true }]);
});

it('refuses a profile this build does not offer with 409, and changes nothing', async () => {
  const closed = Fastify();
  const modules = new ModuleRegistry();
  registerProfileModules(modules, { streamerBot: sb, companionBrain: { start: vi.fn(), stop: vi.fn() }, desktopPresenter: { start: vi.fn(), stop: vi.fn() } });
  const service = new ProfileService({ settings, modules, bus: new EventBus(), offered: { streamer: true, desktop: false } });
  await service.boot();
  await profileRoutes(closed, { profile: service });
  const res = await closed.inject({ method: 'PUT', url: '/api/profile', payload: { profile: 'desktop' } });
  expect(res.statusCode).toBe(409);
  expect(res.json().error).toBe('profile_not_offered');
  expect(settings.get().profile).toBe('streamer');
  expect(sb.stop).not.toHaveBeenCalled();
  await closed.close();
});

it('switches live, without a restart', async () => {
  const res = await app.inject({ method: 'PUT', url: '/api/profile', payload: { profile: 'desktop' } });
  expect(res.statusCode).toBe(200);
  expect(res.json().profile).toBe('desktop');
  expect(res.json().modules.find((m: { id: string }) => m.id === 'streamer-bot').state).toBe('stopped');
  expect(sb.stop).toHaveBeenCalledTimes(1);
  expect(JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8')).profile).toBe('desktop');
});

it.each([{ profile: 'mascot' }, { profile: null }, {}, JSON.stringify('desktop')])('refuses %j and changes nothing', async (payload) => {
  const res = await app.inject({ method: 'PUT', url: '/api/profile', payload: (typeof payload === 'string' ? payload : JSON.stringify(payload)) as never, headers: { 'content-type': 'application/json' } });
  expect(res.statusCode).toBe(400);
  expect(res.json().error).toBe('invalid_profile');
  expect(settings.get().profile).toBe('streamer');
  expect(sb.stop).not.toHaveBeenCalled();
});
