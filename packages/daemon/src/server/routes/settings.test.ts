/** The facts, the user's name and the default persona through the settings API. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { settingsRoutes, type SettingsRouteDeps } from './settings.js';
import { SettingsStore } from '../../settings/store.js';
import { defaultSettings } from '../../settings/defaults.js';
import { ModuleRegistry } from '../../settings/moduleRegistry.js';
import { MODULE_IDS, registerProfileModules } from '../../settings/profileModules.js';
import { ProfileService } from '../../settings/profileService.js';
import { resolveDefaultPersona } from '../../settings/facts.js';
import type { NakamaSettings } from '../../settings/types.js';
import { EventBus } from '../../core/eventBus.js';

let dir: string, app: FastifyInstance;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-a2-settings-')); app = Fastify(); });
afterEach(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });

const PERSONAS = [{ id: 'ember' }, { id: 'tovar' }];

async function serve(settings: Partial<NakamaSettings>, active: string | null = null) {
  const store = new SettingsStore({ ...defaultSettings(), dataDir: dir, ...settings } as NakamaSettings);
  const sb = { start: vi.fn(), stop: vi.fn() };
  const modules = new ModuleRegistry();
  registerProfileModules(modules, { streamerBot: sb, companionBrain: { start: vi.fn(), stop: vi.fn() }, desktopPresenter: { start: vi.fn(), stop: vi.fn() } });
  const profile = new ProfileService({ settings: store, modules, bus: new EventBus() });
  await profile.boot();
  const changed = vi.fn(async () => undefined);
  const user: NonNullable<SettingsRouteDeps['user']> = {
    changed,
    defaultPersona: async () => resolveDefaultPersona(store.get().defaultPersona, PERSONAS, active),
    personaExists: async (id) => PERSONAS.some((p) => p.id === id),
  };
  await settingsRoutes(app, {
    bus: new EventBus(),
    settings: store,
    dispatcher: { getBotUsernames: () => [], setBotUsernames: vi.fn() } as never,
    applySbConnection: vi.fn(),
    sbState: () => 'disconnected',
    facts: { set: (raw) => profile.setFacts(raw) },
    user,
  });
  return { store, modules, sb, changed };
}

const put = (url: string, payload: unknown) => app.inject({ method: 'PUT', url, payload: payload as object });
const DONE = { completedAt: '2026-12-01T00:00:00.000Z' };

describe('PUT /api/settings/facts', () => {
  it('refuses streaming now without the setup with 409 streamer_not_set_up, and nothing starts', async () => {
    const w = await serve({ profile: 'desktop', onboarding: DONE });
    const res = await put('/api/settings/facts', { streamingNow: true });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('streamer_not_set_up');
    expect(w.sb.start).not.toHaveBeenCalled();
    expect(w.store.get().streamingNow ?? false).toBe(false);
  });

  it('refuses a bad patch with 400', async () => {
    await serve({ profile: 'desktop', onboarding: DONE });
    expect((await put('/api/settings/facts', { streamingNow: 'yes' })).statusCode).toBe(400);
    expect((await put('/api/settings/facts', { profile: 'streamer' })).statusCode).toBe(400);
    expect((await put('/api/settings/facts', [1])).statusCode).toBe(400);
  });

  it('turning streaming now off answers the snapshot with the facts and closes Streamer.bot at once', async () => {
    const w = await serve({ profile: 'streamer' });
    expect(w.sb.start).toHaveBeenCalledTimes(1);
    const res = await put('/api/settings/facts', { streamingNow: false });
    expect(res.statusCode).toBe(200);
    expect(res.json().facts).toEqual({ streamerSetUp: true, streamingNow: false, streamDrawIn: 'obs-scene' });
    expect(w.sb.stop).toHaveBeenCalledTimes(1);
    expect(w.modules.isActive(MODULE_IDS.chatWatcher)).toBe(false);
    expect(w.changed).toHaveBeenCalledTimes(1); // the briefs' user line follows
  });
});

describe('PUT /api/settings/user-name', () => {
  it('stores the cleaned name and rewrites the briefs', async () => {
    const w = await serve({ profile: 'desktop', onboarding: DONE });
    const res = await put('/api/settings/user-name', { userName: '  Sam  ' });
    expect(res.statusCode).toBe(200);
    expect(w.store.get().userName).toBe('Sam');
    expect(w.changed).toHaveBeenCalledTimes(1);
  });

  it('refuses a name that is not a string or null with 400', async () => {
    const w = await serve({ profile: 'desktop', onboarding: DONE });
    expect((await put('/api/settings/user-name', { userName: 42 })).statusCode).toBe(400);
    expect(w.changed).not.toHaveBeenCalled();
  });
});

describe('the default persona', () => {
  it('resolves stored, else the active one, else the first created', async () => {
    await serve({ profile: 'desktop', onboarding: DONE }, 'tovar');
    expect((await app.inject('/api/settings/default-persona')).json()).toEqual({ defaultPersona: 'tovar' });
    expect((await put('/api/settings/default-persona', { defaultPersona: 'ember' })).json()).toEqual({ defaultPersona: 'ember' });
    expect((await app.inject('/api/settings/default-persona')).json()).toEqual({ defaultPersona: 'ember' });
    expect((await put('/api/settings/default-persona', { defaultPersona: null })).json()).toEqual({ defaultPersona: 'tovar' });
  });

  it('with no stored and no active persona, the first created', async () => {
    await serve({ profile: 'desktop', onboarding: DONE });
    expect((await app.inject('/api/settings/default-persona')).json()).toEqual({ defaultPersona: 'ember' });
  });

  it('refuses a persona that does not exist with 404, and keeps the stored one', async () => {
    const w = await serve({ profile: 'desktop', onboarding: DONE, defaultPersona: 'ember' });
    expect((await put('/api/settings/default-persona', { defaultPersona: 'ghost' })).statusCode).toBe(404);
    expect(w.store.get().defaultPersona).toBe('ember');
  });
});

describe('PUT /api/settings: the data CLI timers (phase B)', () => {
  it('saves one timer, clamped, answers it in the snapshot, and refuses a dataCli that is not an object with 400', async () => {
    const { store } = await serve({});
    const ok = await put('/api/settings', { dataCli: { digestEveryMin: 30 } });
    expect(ok.statusCode).toBe(200);
    expect(store.get().dataCli).toEqual({ digestEveryMin: 30, passEveryMin: 10 });
    expect(JSON.stringify(ok.json())).toContain('"digestEveryMin":30');
    expect((await put('/api/settings', { dataCli: { passEveryMin: 1 } })).statusCode).toBe(200);
    expect(store.get().dataCli).toEqual({ digestEveryMin: 30, passEveryMin: 10 }); // under the floor is the floor
    expect((await put('/api/settings', { dataCli: 'often' })).statusCode).toBe(400);
  });
});
