/** The five first-screen settings over HTTP: saved through PUT /api/settings, reset by their own
 *  route, and each change published as `companion.prefs` for whoever acts on it. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { settingsRoutes } from './settings.js';
import { SettingsStore } from '../../settings/store.js';
import { defaultSettings } from '../../settings/defaults.js';
import { DEFAULT_COMPANION_PREFS, normalizeCompanionPrefs } from '../../settings/companionPrefs.js';
import { SessionEnergy } from '../../settings/sessionEnergy.js';
import { SessionDistance } from '../../settings/sessionDistance.js';
import { EventBus } from '../../core/eventBus.js';
import type { DaemonEvent } from '../../core/events.js';

/** A connected body between stops (or not yet reported): no level lit. */
const NO_LEVEL = { level: null, connected: true } as const;

let dir: string, app: FastifyInstance, settings: SettingsStore, events: DaemonEvent[], applySb: ReturnType<typeof vi.fn>;
let bus: EventBus, session: SessionEnergy, distance: SessionDistance, body: { connected: boolean }, asked: string[];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nakama-companion-prefs-routes-'));
  settings = new SettingsStore({ ...defaultSettings(), dataDir: dir });
  bus = new EventBus();
  session = new SessionEnergy();
  body = { connected: true };
  asked = [];
  distance = new SessionDistance({ connected: () => body.connected });
  events = [];
  bus.subscribe((e) => events.push(e));
  applySb = vi.fn();
  app = Fastify();
  await settingsRoutes(app, {
    bus,
    settings,
    sessionEnergy: session,
    bodyEnergy: (name) => { asked.push(name); },
    sessionDistance: distance,
    dispatcher: { getBotUsernames: () => ({ configured: [], learned: [] }), setBotUsernames: vi.fn() } as never,
    applySbConnection: applySb,
    sbState: () => 'disconnected',
  });
});
afterEach(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });

it('GET carries the five with their defaults', async () => {
  expect((await app.inject('/api/settings')).json().settings.companion).toEqual(DEFAULT_COMPANION_PREFS);
});

it('a PUT saves a change and publishes it', async () => {
  const res = await app.inject({ method: 'PUT', url: '/api/settings', payload: { companion: { size: 1.4, quietHours: { enabled: true } } } });
  expect(res.statusCode).toBe(200);
  expect(res.json().settings.companion).toMatchObject({ size: 1.4, quietHours: { enabled: true, start: '22:00', end: '08:00' } });
  expect(events).toContainEqual({ type: 'companion.prefs', prefs: res.json().settings.companion });
  expect(applySb).not.toHaveBeenCalled();
});

it('a PUT saves the frame cap and publishes it; a cap other than 30 or 60 is a 400', async () => {
  const res = await app.inject({ method: 'PUT', url: '/api/settings', payload: { companion: { frameCap: 60 } } });
  expect(res.statusCode).toBe(200);
  expect(res.json().settings.companion.frameCap).toBe(60);
  expect(events).toContainEqual({ type: 'companion.prefs', prefs: res.json().settings.companion });
  events.length = 0;
  const bad = await app.inject({ method: 'PUT', url: '/api/settings', payload: { companion: { frameCap: 144 } } });
  expect(bad.statusCode).toBe(400);
  expect(settings.get().companion!.frameCap).toBe(60);
  expect(events).toEqual([]);
});

it('a PUT saves Show FPS counter and publishes it; a value other than true or false is a 400', async () => {
  expect((await app.inject('/api/settings')).json().settings.companion.showFps).toBe(false);
  const res = await app.inject({ method: 'PUT', url: '/api/settings', payload: { companion: { showFps: true } } });
  expect(res.statusCode).toBe(200);
  expect(res.json().settings.companion.showFps).toBe(true);
  expect(events).toContainEqual({ type: 'companion.prefs', prefs: res.json().settings.companion });
  events.length = 0;
  const bad = await app.inject({ method: 'PUT', url: '/api/settings', payload: { companion: { showFps: 'on' } } });
  expect(bad.statusCode).toBe(400);
  expect(settings.get().companion!.showFps).toBe(true);
  expect(events).toEqual([]);
});

it('a bad time is a 400 and changes nothing', async () => {
  const res = await app.inject({ method: 'PUT', url: '/api/settings', payload: { companion: { quietHours: { start: '99:00' } } } });
  expect(res.statusCode).toBe(400);
  expect(settings.get().companion).toEqual(DEFAULT_COMPANION_PREFS);
  expect(events).toEqual([]);
});

describe('the session`s energy and the Settings control', () => {
  const inForce = () => session.over(normalizeCompanionPrefs(settings.get().companion)).energy;
  const put = (companion: unknown) => app.inject({ method: 'PUT', url: '/api/settings', payload: { companion } });

  it('the control set to the value it already shows wins back from a spoken energy, before the change is published', async () => {
    await put({ energy: 'calm' });
    session.set('lively'); // spoken, and accepted by the renderer
    expect(inForce()).toBe('lively');
    const published: unknown[] = [];
    bus.subscribe((e) => { if (e.type === 'companion.prefs') published.push(inForce()); });
    expect((await put({ energy: 'calm' })).statusCode).toBe(200);
    expect(inForce()).toBe('calm');
    expect(published).toEqual(['calm']); // the change feed reads the prefs in force when the event lands
  });

  it('a save that carries no energy keeps the session`s; a refused save keeps it too', async () => {
    session.set('hyper');
    await put({ size: 1.4 });
    expect(inForce()).toBe('hyper');
    expect((await put({ energy: 'jet' })).statusCode).toBe(400);
    expect(inForce()).toBe('hyper');
  });

  it('the control put back to "the profile decides", and a reset, give the word back as well', async () => {
    session.set('hyper');
    await put({ energy: null });
    expect(inForce()).toBeNull();
    session.set('hyper');
    await app.inject({ method: 'POST', url: '/api/settings/companion/reset' });
    expect(inForce()).toBeNull();
  });
});

describe('the energy in force reaches every page (energy display syncs)', () => {
  it('red from the walk: a brain energy the renderer accepted is published as companion.live, and the save is untouched', async () => {
    await app.inject({ method: 'PUT', url: '/api/settings', payload: { companion: { energy: 'hyper' } } });
    events.length = 0;
    session.set('idle'); // "go idle", accepted (body.ts → index.ts → SessionEnergy)
    expect(events).toEqual([{ type: 'companion.live', live: { energy: 'idle', distance: NO_LEVEL } }]);
    expect(settings.get().companion?.energy).toBe('hyper'); // a brain command never saves the setting
  });

  it('GET carries the live energy, so a page that loads or reloads reads it', async () => {
    expect((await app.inject('/api/settings')).json().live).toEqual({ energy: null, distance: NO_LEVEL });
    session.set('idle');
    expect((await app.inject('/api/settings')).json().live).toEqual({ energy: 'idle', distance: NO_LEVEL });
  });

  it('a Settings save of the energy gives the word back: live goes null on the event and in the answer', async () => {
    session.set('idle');
    events.length = 0;
    const res = await app.inject({ method: 'PUT', url: '/api/settings', payload: { companion: { energy: 'calm' } } });
    expect(res.json().live).toEqual({ energy: null, distance: NO_LEVEL });
    expect(events).toContainEqual({ type: 'companion.live', live: { energy: null, distance: NO_LEVEL } });
  });

  it('once the server closes, a later change publishes nothing', async () => {
    await app.close();
    events.length = 0;
    session.set('hyper');
    expect(events).toEqual([]);
  });
});

describe('the distance the body is at reaches every page (the distance axis)', () => {
  it('red: a level the body reports is published as companion.live with the energy in force beside it', async () => {
    session.set('calm');
    events.length = 0;
    distance.follow('close_up');
    expect(events).toEqual([{ type: 'companion.live', live: { energy: 'calm', distance: { level: 'close_up', connected: true } } }]);
  });

  it('an energy change carries the distance in force, so one event never wipes the other', async () => {
    distance.follow('far');
    events.length = 0;
    session.set('idle');
    expect(events).toEqual([{ type: 'companion.live', live: { energy: 'idle', distance: { level: 'far', connected: true } } }]);
  });

  it('GET carries the live distance; between stops lights nothing; no body says so', async () => {
    distance.follow('default');
    expect((await app.inject('/api/settings')).json().live.distance).toEqual({ level: 'default', connected: true });
    distance.follow(null);
    expect((await app.inject('/api/settings')).json().live.distance).toEqual(NO_LEVEL);
    body.connected = false;
    distance.bodyChanged();
    expect((await app.inject('/api/settings')).json().live.distance).toEqual({ level: null, connected: false });
  });

  it('a Settings save never touches the distance (live only, never saved)', async () => {
    distance.follow('far');
    const res = await app.inject({ method: 'PUT', url: '/api/settings', payload: { companion: { energy: 'calm' } } });
    expect(res.json().live.distance).toEqual({ level: 'far', connected: true });
    expect((settings.get().companion as unknown as Record<string, unknown>).distance).toBeUndefined();
  });

  it('once the server closes, a distance change publishes nothing', async () => {
    await app.close();
    events.length = 0;
    distance.follow('far');
    expect(events).toEqual([]);
  });
});

it('reset restores the five, publishes them, and says memories are kept', async () => {
  await app.inject({ method: 'PUT', url: '/api/settings', payload: { companion: { size: 2, sleepWhenFullscreen: false } } });
  events.length = 0;
  const res = await app.inject({ method: 'POST', url: '/api/settings/companion/reset' });
  expect(res.statusCode).toBe(200);
  expect(res.json().settings.companion).toEqual(DEFAULT_COMPANION_PREFS);
  expect(res.json().memoriesKept).toBe(true);
  expect(events).toContainEqual({ type: 'companion.prefs', prefs: DEFAULT_COMPANION_PREFS });
});

describe('the Studio`s Any sends any as a session energy (B3)', () => {
  const put = (companion: unknown) => app.inject({ method: 'PUT', url: '/api/settings', payload: { companion } });

  it('any is asked of the body through the energy door and never saved; it is live once the renderer takes it', async () => {
    await put({ energy: 'calm' });
    events.length = 0;
    const res = await put({ energy: 'any' });
    expect(res.statusCode).toBe(200);
    expect(asked).toEqual(['any']);
    expect(settings.get().companion?.energy).toBe('calm'); // the saved level stays the default a start begins from
    expect(events.filter((e) => e.type === 'companion.prefs')).toEqual([]); // nothing saved, nothing to re-send
    session.follow({ mood: 'any', taken: 'any' }); // the renderer took it
    expect((await app.inject('/api/settings')).json().live.energy).toBe('any');
  });

  it('a told level afterwards replaces it: saved, and asked of the body even when it is the level already saved', async () => {
    await put({ energy: 'calm' });
    session.follow({ mood: 'any', taken: 'any' });
    asked.length = 0;
    expect((await put({ energy: 'calm' })).statusCode).toBe(200);
    expect(settings.get().companion?.energy).toBe('calm');
    expect(asked).toEqual(['calm']); // the body ends any on a told level (a same-level prefs alone keeps it picking)
  });

  it('"Use the default" under any asks the body for the default level', async () => {
    session.follow({ mood: 'any', taken: 'any' });
    await put({ energy: null, range: null });
    expect(asked).toEqual(['lively']); // the profile's default level (no profile saved reads as the legacy streamer's)
  });

  it('a level saved while no any is in force asks the body nothing (the prefs carry it, as ever)', async () => {
    await put({ energy: 'hyper' });
    expect(asked).toEqual([]);
  });

  it('any beside other fields saves those and still never saves any', async () => {
    const res = await put({ energy: 'any', size: 1.4 });
    expect(res.statusCode).toBe(200);
    expect(settings.get().companion).toMatchObject({ size: 1.4, energy: null });
    expect(asked).toEqual(['any']);
  });
});
