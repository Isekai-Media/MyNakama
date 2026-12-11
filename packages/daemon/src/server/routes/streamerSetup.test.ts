/** Set up streamer mode from Settings (A2's Q3): `streamerSetUp` flips to true only on a passing test, and the
 *  test connection closes again whether the user finishes, fails or leaves. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SettingsStore } from '../../settings/store.js';
import { defaultSettings } from '../../settings/defaults.js';
import { streamerSetupRoutes, type SetupSb } from './streamerSetup.js';
import type { ObsSetupDeps } from '../../stream/obs/obsSetup.js';
import type { ObsCheck } from '../../stream/obs/obsReader.js';

let dir: string, app: FastifyInstance, store: SettingsStore, sb: SetupSb, obsSeen: ObsCheck;
const hub = { watched: true, send: () => undefined };

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nakama-setup-trial-routes-'));
  store = new SettingsStore({ ...defaultSettings(), dataDir: dir, profile: 'desktop', streamerSetUp: false, streamingNow: false, onboarding: { completedAt: '2026-12-01T00:00:00.000Z' } } as never);
  sb = { state: 'reconnecting', lastError: 'connect ECONNREFUSED 127.0.0.1:8080', url: 'ws://127.0.0.1:8080/', passwordSet: false };
  obsSeen = { state: 'unreachable' } as ObsCheck;
  const obs: ObsSetupDeps = { port: () => 4455, savePort: async () => undefined, passwordSet: () => false, savePassword: async () => undefined, check: async () => obsSeen };
  app = Fastify();
  await streamerSetupRoutes(app, { settings: store, sb: () => sb, hub, obs });
});
afterEach(async () => { await store.setupTrial.close(); await app.close(); await rm(dir, { recursive: true, force: true }); });

const open = () => app.inject({ method: 'POST', url: '/api/streamer-setup/trial' });
const finish = () => app.inject({ method: 'POST', url: '/api/streamer-setup/trial/finish' });

it('a pass: Streamer.bot connects during the trial, finishing sets the streamer up and closes the test connection', async () => {
  expect((await open()).json()).toEqual({ open: true, setUp: false, passed: [] });
  expect(store.setupTrial.isOpen()).toBe(true);
  sb = { ...sb, state: 'connected', lastError: undefined };
  await app.inject('/api/streamer-setup/chat');
  const res = await finish();
  expect(res.statusCode).toBe(200);
  expect(res.json()).toEqual({ open: false, setUp: true, passed: ['chat'] });
  expect(store.get().streamerSetUp).toBe(true);
  expect(store.get().streamingNow).toBe(false); // set up, not live: the user turns streaming on at the top of General
  expect(store.setupTrial.isOpen()).toBe(false);
  // The setup was just walked here: it is not owed again, so turning streaming on later never fills the window with it.
  expect(store.get().streamerSetup?.due).toBe(false);
  await store.setStreamFacts({ streamingNow: true });
  expect(store.get().profile).toBe('streamer');
  expect(store.get().streamerSetup?.due).toBe(false);
});

it('OBS seeing the overlay during the trial is a pass too', async () => {
  await open();
  obsSeen = { state: 'found' } as ObsCheck;
  await app.inject('/api/streamer-setup/obs');
  expect((await finish()).json()).toMatchObject({ setUp: true, passed: ['obs'] });
});

it('a fail: nothing connected, finishing is refused, nothing is set up, and the test connection closes', async () => {
  await open();
  await app.inject('/api/streamer-setup/chat'); // still unreachable
  const res = await finish();
  expect(res.statusCode).toBe(409);
  expect(res.json()).toMatchObject({ error: 'test_not_passed', setUp: false });
  expect(store.get().streamerSetUp).toBe(false);
  expect(store.setupTrial.isOpen()).toBe(false);
});

it('a leave: the user walks away mid-setup, the test connection closes and nothing is set up', async () => {
  await open();
  sb = { ...sb, state: 'connected', lastError: undefined };
  await app.inject('/api/streamer-setup/chat'); // it even passed, but the user left
  expect((await app.inject({ method: 'DELETE', url: '/api/streamer-setup/trial' })).json()).toEqual({ open: false, setUp: false, passed: [] });
  expect(store.setupTrial.isOpen()).toBe(false);
  expect(store.get().streamerSetUp).toBe(false);
});

it('a streamer already set up opens no trial (their connections follow Streaming now)', async () => {
  await store.setStreamFacts({ streamerSetUp: true });
  expect((await open()).json()).toEqual({ open: false, setUp: true, passed: [] });
  expect(store.setupTrial.isOpen()).toBe(false);
});
