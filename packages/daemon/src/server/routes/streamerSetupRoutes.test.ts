/** The streamer setup's routes: its state, chat's live status with a plain reason, and two harmless
 *  test reactions that reach the overlay without waking the brain (no model call). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SettingsStore } from '../../settings/store.js';
import { defaultSettings } from '../../settings/defaults.js';
import { streamerSetupRoutes, type SetupSb } from './streamerSetup.js';
import type { AvatarCommand } from '../../avatar/types.js';
import { EventBus } from '../../core/eventBus.js';
import type { ChatEvent } from '../../stream/chat/types.js';
import websocket from '@fastify/websocket';
import { AvatarHub } from '../../avatar/hub.js';
import { avatarRoutes } from './avatar.js';

let dir: string, app: FastifyInstance, store: SettingsStore;
const sent: AvatarCommand[] = [];
const hub = { connected: true, get watched() { return this.connected; }, send: (cmd: AvatarCommand) => { sent.push(cmd); } };
let sb: SetupSb;
let bus: EventBus;
let clock = 2000;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nakama-setup-routes-'));
  store = new SettingsStore({ ...defaultSettings(), dataDir: dir, profile: 'streamer' });
  sent.length = 0;
  hub.connected = true;
  sb = { state: 'reconnecting', lastError: 'connect ECONNREFUSED 127.0.0.1:8080', url: 'ws://127.0.0.1:8080/', passwordSet: false };
  app = Fastify();
  bus = new EventBus();
  clock = 2000;
  await streamerSetupRoutes(app, { settings: store, sb: () => sb, hub, bus, now: () => clock });
});
afterEach(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });

it('never offered: not due, every step left', async () => {
  expect((await app.inject('/api/streamer-setup')).json()).toEqual({ due: false, done: [], overlayWorld: null, overlaySize: null, shadowOff: [], facecamRect: null, sourceMarks: {}, remaining: ['stage', 'obs', 'chat'] });
});

it('a step finished and the stage chosen are kept; a wrong value is a 400', async () => {
  await store.completeOnboarding(new Date());
  const res = await app.inject({ method: 'PUT', url: '/api/streamer-setup', payload: { finished: 'stage', overlayWorld: 'obs_stage_stone' } });
  expect(res.json()).toMatchObject({ due: true, done: ['stage'], overlayWorld: 'obs_stage_stone', remaining: ['obs', 'chat'] });
  expect(store.get().streamerSetup?.overlayWorld).toBe('obs_stage_stone');
  expect((await app.inject({ method: 'PUT', url: '/api/streamer-setup', payload: { overlaySize: 'huge' } })).statusCode).toBe(400);
});

it('chat\'s live status says why it is not connected, and the port', async () => {
  expect((await app.inject('/api/streamer-setup/chat')).json()).toEqual({ state: 'reconnecting', problem: 'unreachable', port: 8080, heard: null });
  sb = { ...sb, state: 'connected', lastError: undefined };
  expect((await app.inject('/api/streamer-setup/chat')).json()).toEqual({ state: 'connected', problem: null, port: 8080, heard: null });
});

it('"Test it" sends a harmless reaction and a hello bubble to the overlay, and says whether one is watching', async () => {
  expect((await app.inject({ method: 'POST', url: '/api/streamer-setup/test-overlay' })).json()).toEqual({ watching: true });
  expect(sent.map((c) => c.cmd)).toEqual(['intent', 'think']);
  expect(sent[0]).toMatchObject({ kind: 'follow', speak: false });
  expect(sent[1]).toMatchObject({ on: true });
  hub.connected = false;
  expect((await app.inject({ method: 'POST', url: '/api/streamer-setup/test-overlay' })).json()).toEqual({ watching: false });
});

it('"Send a test chat" makes the companion react to a chat line, without the brain', async () => {
  expect((await app.inject({ method: 'POST', url: '/api/streamer-setup/test-chat' })).json()).toEqual({ watching: true });
  expect(sent.map((c) => c.cmd)).toEqual(['intent', 'think']);
  expect(sent[0]).toMatchObject({ kind: 'mention', speak: false });
  expect((sent[1] as { text?: string }).text).toMatch(/chat/i);
});

it('a real listen socket alone never makes either setup test report a drawing renderer', async () => {
  const realHub = new AvatarHub({ bus });
  const a = Fastify();
  await a.register(websocket);
  await avatarRoutes(a, { hub: realHub, store: {} as never, bus });
  await streamerSetupRoutes(a, { settings: store, sb: () => sb, hub: realHub });
  await a.ready();
  const listen = await a.injectWS('/avatar?source=listen');
  try {
    expect(realHub.connected).toBe(true);
    expect(realHub.snapshot().renderers.map(r => r.source)).toEqual(['listen']);
    for (const path of ['test-overlay', 'test-chat']) {
      expect((await a.inject({ method: 'POST', url: `/api/streamer-setup/${path}` })).json()).toEqual({ watching: false });
    }
    const overlay = await a.injectWS('/avatar?source=overlay');
    try { expect((await a.inject({ method: 'POST', url: '/api/streamer-setup/test-overlay' })).json()).toEqual({ watching: true }); }
    finally { overlay.terminate(); }
  } finally { listen.terminate(); await a.close(); }
});

it('nothing here writes outside its own record', async () => {
  const before = { ...store.get(), streamerSetup: undefined };
  await app.inject({ method: 'PUT', url: '/api/streamer-setup', payload: { due: false } });
  expect({ ...store.get(), streamerSetup: undefined }).toEqual(before);
  vi.restoreAllMocks();
});

const chat = (o: Partial<ChatEvent>): ChatEvent => ({ id: 'c1', ts: 999_999 /* the platform's clock: not used */, platform: 'twitch', username: 'mo', displayName: 'Mo', message: 'hello there', ...o } as ChatEvent);

it('a real chat line through Streamer.bot is the proof: the latest one received after "since", never a test chat', async () => {
  bus.publish({ type: 'chat.message', chat: chat({ test: true, displayName: 'Nakama Test' }) });
  expect((await app.inject('/api/streamer-setup/chat?since=1000')).json().heard).toBeNull();
  bus.publish({ type: 'chat.message', chat: chat({}) });
  expect((await app.inject('/api/streamer-setup/chat?since=1000')).json().heard).toEqual({ name: 'Mo', text: 'hello there', at: 2000 });
  expect((await app.inject('/api/streamer-setup/chat?since=3000')).json().heard).toBeNull(); // before Connect: not proof
});

it('the line shown is short and kept in memory only', async () => {
  bus.publish({ type: 'chat.message', chat: chat({ message: 'x'.repeat(500) }) });
  expect((await app.inject('/api/streamer-setup/chat?since=0')).json().heard.text.length).toBeLessThanOrEqual(80);
  expect(JSON.stringify(store.get())).not.toContain('xxxx');
});

describe('the read-only OBS check', () => {
  const obsDeps = (state: string, extra: object = {}) => ({
    port: () => 4455,
    savePort: vi.fn(async () => undefined),
    passwordSet: () => false,
    savePassword: vi.fn(async () => undefined),
    check: vi.fn(async () => ({ state, ...extra })),
  });

  async function withObs(obs: ReturnType<typeof obsDeps>) {
    const a = Fastify();
    await streamerSetupRoutes(a, { settings: store, sb: () => sb, hub, bus, obs: obs as never });
    return a;
  }

  it('found: the setup\'s OBS step ticks itself', async () => {
    await store.completeOnboarding(new Date());
    const a = await withObs(obsDeps('found', { sources: ['Nakama'] }));
    expect((await a.inject('/api/streamer-setup/obs')).json()).toEqual({ port: 4455, passwordSet: false, state: 'found', sources: ['Nakama'] });
    expect(store.get().streamerSetup?.done).toContain('obs');
    await a.close();
  });

  it('unreachable: says so, and the step stays as it was', async () => {
    await store.completeOnboarding(new Date());
    const a = await withObs(obsDeps('unreachable'));
    expect((await a.inject('/api/streamer-setup/obs')).json().state).toBe('unreachable');
    expect(store.get().streamerSetup?.done).not.toContain('obs');
    await a.close();
  });

  it('passes the read-only overlay address and answer facts through to the dashboard', async () => {
    const overlaySources = [{ name: 'Chat', url: 'http://127.0.0.1:3741/overlay/chat', answers: false }];
    const a = await withObs(obsDeps('missing', { overlaySources }));
    try { expect((await a.inject('/api/streamer-setup/obs')).json()).toMatchObject({ state: 'missing', overlaySources }); }
    finally { await a.close(); }
  });

  it('the connection: a port from 1 to 65535 and a password, which is never returned', async () => {
    const obs = obsDeps('missing');
    const a = await withObs(obs);
    const res = await a.inject({ method: 'PUT', url: '/api/streamer-setup/obs', payload: { port: 4460, password: 'pw-123' } });
    expect(res.json()).toEqual({ port: 4455, passwordSet: false });
    expect(res.body).not.toContain('pw-123');
    expect(obs.savePort).toHaveBeenCalledWith(4460);
    expect(obs.savePassword).toHaveBeenCalledWith('pw-123');
    await a.inject({ method: 'PUT', url: '/api/streamer-setup/obs', payload: { clearPassword: true } });
    expect(obs.savePassword).toHaveBeenLastCalledWith(null);
    for (const bad of [{ port: 0 }, { port: 70000 }, { port: 'x' }, { password: 5 }]) {
      expect((await a.inject({ method: 'PUT', url: '/api/streamer-setup/obs', payload: bad })).statusCode).toBe(400);
    }
    await a.close();
  });
});

it('the shadow switch: a world switched off is kept and served; a bad name is a 400', async () => {
  await store.completeOnboarding(new Date());
  const res = await app.inject({ method: 'PUT', url: '/api/streamer-setup', payload: { shadowOff: ['obs_stage_wood'] } });
  expect(res.json()).toMatchObject({ shadowOff: ['obs_stage_wood'] });
  expect((await app.inject('/api/streamer-setup')).json().shadowOff).toEqual(['obs_stage_wood']);
  expect((await app.inject({ method: 'PUT', url: '/api/streamer-setup', payload: { shadowOff: ['../x'] } })).statusCode).toBe(400);
});

it('the face-cam frame: a rectangle on its canvas is kept and served rounded; outside the canvas is a 400', async () => {
  await store.completeOnboarding(new Date());
  const res = await app.inject({ method: 'PUT', url: '/api/streamer-setup', payload: { facecamRect: { x: 10.4, y: 20.6, w: 300, h: 200 }, canvasPx: { w: 1920, h: 1080 } } });
  expect(res.json()).toMatchObject({ facecamRect: { x: 10, y: 21, w: 300, h: 200 } });
  expect((await app.inject('/api/streamer-setup')).json().facecamRect).toEqual({ x: 10, y: 21, w: 300, h: 200 });
  expect((await app.inject({ method: 'PUT', url: '/api/streamer-setup', payload: { facecamRect: { x: 1800, y: 0, w: 300, h: 200 }, canvasPx: { w: 1920, h: 1080 } } })).statusCode).toBe(400);
});

it('a source mark is set through the PUT and read back in the view; a wrong one is a 400 (the OBS environment)', async () => {
  const put = (sourceMark: unknown) => app.inject({ method: 'PUT', url: '/api/streamer-setup', payload: { sourceMark } });
  expect((await put({ scene: 'Live', source: 'Face Cam', mark: 'perch' })).json().sourceMarks).toEqual({ Live: { 'Face Cam': 'perch' } });
  expect((await put({ scene: 'Live', source: 'Box', mark: 'obstacle' })).json().sourceMarks).toEqual({ Live: { 'Face Cam': 'perch', Box: 'obstacle' } });
  const bad = await put({ scene: 'Live', source: 'Box', mark: 'wall' });
  expect(bad.statusCode).toBe(400);
  expect((await app.inject('/api/streamer-setup')).json().sourceMarks).toEqual({ Live: { 'Face Cam': 'perch', Box: 'obstacle' } });
});

it('two mark clicks for different sources arriving together both survive: each patch reads the latest record inside the one queue (review finding 5)', async () => {
  const put = (source: string, mark: string) => app.inject({ method: 'PUT', url: '/api/streamer-setup', payload: { sourceMark: { scene: 'Live', source, mark } } });
  const [a, b] = await Promise.all([put('Face Cam', 'perch'), put('Box', 'obstacle')]);
  expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
  const both = { Live: { 'Face Cam': 'perch', Box: 'obstacle' } };
  expect((await app.inject('/api/streamer-setup')).json().sourceMarks).toEqual(both);
  // A racing non-mark write (a step finished, a size chosen) keeps the marks too.
  await Promise.all([put('Logo', 'obstacle'), app.inject({ method: 'PUT', url: '/api/streamer-setup', payload: { overlaySize: 'full' } })]);
  const view = (await app.inject('/api/streamer-setup')).json();
  expect(view.sourceMarks).toEqual({ Live: { 'Face Cam': 'perch', Box: 'obstacle', Logo: 'obstacle' } });
  expect(view.overlaySize).toBe('full');
});

it('a trimmed floor is refused with a 400 that names the world; a saved one still loads as OBS (the floors trimmed to stone)', async () => {
  await store.completeOnboarding(new Date());
  for (const world of ['obs_stage_wood', 'obs_stage_grass', 'obs_stage']) {
    const res = await app.inject({ method: 'PUT', url: '/api/streamer-setup', payload: { overlayWorld: world } });
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toContain(world);
  }
  expect(store.get().streamerSetup?.overlayWorld).toBeNull();
  expect((await app.inject({ method: 'PUT', url: '/api/streamer-setup', payload: { overlayWorld: 'obs_stage_facecam' } })).json().overlayWorld).toBe('obs_stage_facecam');
});
