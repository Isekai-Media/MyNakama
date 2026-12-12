/** The onboarding surface: whether it is needed, and its completion (the first memory + done). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ONBOARDING_ARRIVED_PATH, ONBOARDING_LOG_PATH, ONBOARDING_MEET_PATH } from '@nakama/contracts/onboarding';
import Fastify, { type FastifyInstance } from 'fastify';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onboardingRoutes } from './onboarding.js';
import { SettingsStore } from '../../settings/store.js';
import { defaultSettings } from '../../settings/defaults.js';
import { loadSettings } from '../../settings/load.js';
import { FIRST_MEETING_FILE } from '../../onboarding/firstMeeting.js';

let dir: string, app: FastifyInstance, settings: SettingsStore;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nakama-onboarding-routes-'));
  settings = new SettingsStore({ ...defaultSettings(), dataDir: dir, profile: null });
  app = Fastify();
  await onboardingRoutes(app, { settings });
});
afterEach(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });

const body = { answers: [{ id: 'name', question: 'What should I call you?', answer: 'Mo', spoken: false }] };

it('a fresh install needs onboarding', async () => {
  expect((await app.inject('/api/onboarding')).json()).toEqual({ needed: true, completedAt: null, arrival: null, brain: 'none' });
});

it('completing it keeps the answers as the first memory and remembers done', async () => {
  const res = await app.inject({ method: 'POST', url: '/api/onboarding/complete', payload: body });
  expect(res.statusCode).toBe(200);
  expect(res.json().needed).toBe(false);
  expect(typeof res.json().completedAt).toBe('string');
  expect(await readFile(join(dir, FIRST_MEETING_FILE), 'utf8')).toContain('> Mo');
  expect(settings.get().onboarding?.completedAt).toBe(res.json().completedAt);
});

it('refuses malformed answers and writes nothing', async () => {
  const res = await app.inject({ method: 'POST', url: '/api/onboarding/complete', payload: { answers: 'Mo' } });
  expect(res.statusCode).toBe(400);
  expect(res.json().error).toBe('invalid_answers');
  expect(settings.get().onboarding).toBeUndefined();
  await expect(stat(join(dir, FIRST_MEETING_FILE))).rejects.toThrow();
});

it('a fresh install seeded before the started marker gets one on its first read, so an interrupted run is kept', async () => {
  expect(settings.get().onboarding?.startedAt).toBeUndefined();
  expect((await app.inject('/api/onboarding')).json().needed).toBe(true);
  expect(typeof settings.get().onboarding?.startedAt).toBe('string');
  await settings.chooseProfile('desktop'); // the picker's Continue
  expect((await app.inject('/api/onboarding')).json().needed).toBe(true);
});

it('a legacy install is never marked started by a read', async () => {
  const legacy = new SettingsStore({ ...defaultSettings(), dataDir: dir, profile: 'streamer' });
  const other = Fastify();
  await onboardingRoutes(other, { settings: legacy });
  expect((await other.inject('/api/onboarding')).json().needed).toBe(false);
  expect(legacy.get().onboarding).toBeUndefined();
  await other.close();
});

it('completing it refreshes the profile after the completion is saved, so the first-run hold releases at once', async () => {
  const seen: (string | undefined)[] = [];
  const profile = { refresh: vi.fn(async () => { seen.push(settings.get().onboarding?.completedAt); }) };
  const other = Fastify();
  await onboardingRoutes(other, { settings, profile });
  expect((await other.inject({ method: 'POST', url: '/api/onboarding/complete', payload: body })).statusCode).toBe(200);
  expect(profile.refresh).toHaveBeenCalledTimes(1);
  expect(typeof seen[0]).toBe('string');
  await other.close();
});

it('a refused completion never refreshes the profile', async () => {
  const profile = { refresh: vi.fn(async () => undefined) };
  const other = Fastify();
  await onboardingRoutes(other, { settings, profile });
  expect((await other.inject({ method: 'POST', url: '/api/onboarding/complete', payload: { answers: 'Mo' } })).statusCode).toBe(400);
  expect(profile.refresh).not.toHaveBeenCalled();
  await other.close();
});

it('a desktop folder that never ran the first run is asked (gap 1), and a read marks it started', async () => {
  const folder = new SettingsStore({ ...defaultSettings(), dataDir: dir, profile: 'desktop' });
  const other = Fastify();
  await onboardingRoutes(other, { settings: folder });
  expect((await other.inject('/api/onboarding')).json()).toMatchObject({ needed: true, completedAt: null, arrival: null });
  expect(typeof folder.get().onboarding?.startedAt).toBe('string');
  await other.close();
});

describe('the Arrive card and the Brain word (design § 11)', () => {
  it('the Brain word rides every read, from the reader the server wires', async () => {
    const other = Fastify();
    await onboardingRoutes(other, { settings, brain: async () => 'asking' });
    expect((await other.inject('/api/onboarding')).json().brain).toBe('asking');
    await other.close();
  });

  it('a desktop first run ends with the card; "Got it" records arrivedAt and the card is gone', async () => {
    await settings.chooseProfile('desktop');
    const done = (await app.inject({ method: 'POST', url: '/api/onboarding/complete', payload: { ...body, micRefused: true } })).json();
    expect(done.arrival).toEqual({ companionName: null, talk: 'type', wakePhrase: null, brain: 'none', tray: true });
    // Quit before "Got it": the next launch reads the card again.
    expect((await app.inject('/api/onboarding')).json().arrival?.brain).toBe('none');
    const arrived = await app.inject({ method: 'POST', url: ONBOARDING_ARRIVED_PATH });
    expect(arrived.statusCode).toBe(200);
    expect(arrived.json().arrival).toBeNull();
    expect(typeof settings.get().onboarding?.arrivedAt).toBe('string');
    expect((await app.inject('/api/onboarding')).json()).toMatchObject({ needed: false, arrival: null, brain: 'none' });
  });

  it('a fresh desktop card reads type (it answers without being named); wake turned on in Settings names the companion, bare, and off again reads type', async () => {
    await app.close();
    app = Fastify();
    await onboardingRoutes(app, { settings, companionName: async () => 'Tovar' });
    await settings.chooseProfile('desktop');
    const done = (await app.inject({ method: 'POST', url: '/api/onboarding/complete', payload: body })).json();
    expect(done.arrival).toEqual({ companionName: null, talk: 'type', wakePhrase: null, brain: 'none', tray: true });
    await settings.update({ conversation: { wake: { on: true } } });
    expect((await app.inject('/api/onboarding')).json().arrival).toEqual({ companionName: null, talk: 'wake', wakePhrase: 'Tovar', brain: 'none', tray: true });
    await settings.update({ conversation: { wake: { on: false } } });
    expect((await app.inject('/api/onboarding')).json().arrival).toMatchObject({ talk: 'type', wakePhrase: null });
    await settings.update({ conversation: { wake: { on: true, words: ['yo'], general: { agent: false } } } });
    expect((await app.inject('/api/onboarding')).json().arrival).toMatchObject({ talk: 'wake', wakePhrase: 'Tovar' });
  });

  it('a re-run completed after the dismissal shows the card again', async () => {
    await settings.chooseProfile('desktop');
    await app.inject({ method: 'POST', url: '/api/onboarding/complete', payload: body });
    await app.inject({ method: 'POST', url: ONBOARDING_ARRIVED_PATH });
    await new Promise((r) => setTimeout(r, 5));
    const rerun = (await app.inject({ method: 'POST', url: '/api/onboarding/complete', payload: body })).json();
    expect(rerun.arrival).not.toBeNull();
  });

  it('a streamer never gets the card, but still reads the Brain word', async () => {
    await settings.chooseProfile('streamer');
    const done = (await app.inject({ method: 'POST', url: '/api/onboarding/complete', payload: body })).json();
    expect(done).toMatchObject({ arrival: null, brain: 'none' });
  });

  it('the mic refusal reaches the first memory; a malformed one is refused', async () => {
    await app.inject({ method: 'POST', url: '/api/onboarding/complete', payload: { ...body, micRefused: true } });
    expect(await readFile(join(dir, FIRST_MEETING_FILE), 'utf8')).toContain('The mic was not allowed');
    const bad = await app.inject({ method: 'POST', url: '/api/onboarding/complete', payload: { ...body, micRefused: 'yes' } });
    expect(bad.statusCode).toBe(400);
  });
});

describe('the first run in its final order', () => {
  const empty = { answers: [] };
  /** A fresh install, as load.ts writes one: the first run is owed (`onboarding.startedAt`) until it completes. */
  async function owed(answer: 'streamer' | 'desktop') {
    const fresh = new SettingsStore({ ...defaultSettings(), dataDir: dir, profile: null, onboarding: { startedAt: '2026-12-07T00:00:00.000Z' } });
    const server = Fastify();
    await onboardingRoutes(server, { settings: fresh });
    await fresh.chooseProfile(answer);
    const res = await server.inject({ method: 'POST', url: '/api/onboarding/complete', payload: empty });
    await server.close();
    return { res, fresh };
  }

  it('a streamer "yes" leaves the streamer set up and not streaming when the first run finishes', async () => {
    const { res, fresh } = await owed('streamer');
    expect(res.statusCode).toBe(200);
    expect(fresh.get()).toMatchObject({ streamerSetUp: true, streamingNow: false, profile: 'desktop' });
    expect(fresh.get().streamerSetup?.due).toBe(true); // the setup it walked (or left for later) stays on the Streamer tab
  });

  it('a "no" leaves the streamer not set up and not streaming', async () => {
    const { fresh } = await owed('desktop');
    expect(fresh.get()).toMatchObject({ streamerSetUp: false, streamingNow: false, profile: 'desktop' });
    expect(fresh.get().onboarding?.completedAt).toBeTruthy();
  });

  it('a re-run from Settings by an install that owed none changes no fact', async () => {
    const done = new SettingsStore({ ...defaultSettings(), dataDir: dir, profile: 'streamer', streamerSetUp: true, streamingNow: true, onboarding: { completedAt: '2026-12-01T00:00:00.000Z' } });
    const other = Fastify();
    await onboardingRoutes(other, { settings: done });
    await other.inject({ method: 'POST', url: '/api/onboarding/complete', payload: empty });
    expect(done.get()).toMatchObject({ streamerSetUp: true, streamingNow: true });
    await other.close();
  });

  it("an install older than profiles (profile streamer, no onboarding key, read from its file) is never sent through the first run", async () => {
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ profile: 'streamer' }), 'utf-8');
    const loaded = new SettingsStore(await loadSettings(dir));
    const other = Fastify();
    await onboardingRoutes(other, { settings: loaded });
    expect((await other.inject('/api/onboarding')).json().needed).toBe(false);
    expect(loaded.get().onboarding).toBeUndefined();
    expect(JSON.parse(await readFile(join(dir, 'settings.json'), 'utf-8')).onboarding).toBeUndefined();
    await other.close();
  });

  it('logs a step line and refuses one carrying words the user typed or an unknown step', async () => {
    const ok = await app.inject({ method: 'POST', url: ONBOARDING_LOG_PATH, payload: { step: 'brain', event: 'answered', kind: 'claude' } });
    expect(ok.statusCode).toBe(200);
    for (const bad of [{ step: 'egg', event: 'entered' }, { step: 'name', event: 'answered', kind: 'Sam Rocks' }, { step: 'name', event: 'answered', name: 'Sam' }]) {
      const res = await app.inject({ method: 'POST', url: ONBOARDING_LOG_PATH, payload: bad });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe('invalid_log_line');
    }
  });

  it('meeting the companion greets the user by name in its bubble: waking up with a brain, asking for one without', async () => {
    const said: string[] = [];
    await settings.setUserName('Sam');
    const withBrain = Fastify();
    await onboardingRoutes(withBrain, { settings, brain: async () => 'ready', say: (t) => said.push(t) });
    expect((await withBrain.inject({ method: 'POST', url: ONBOARDING_MEET_PATH })).json()).toEqual({ brain: 'ready', said: "Hi Sam! I'm waking up, one moment…" });
    await withBrain.close();
    const none = Fastify();
    await onboardingRoutes(none, { settings, brain: async () => 'none', say: (t) => said.push(t) });
    expect((await none.inject({ method: 'POST', url: ONBOARDING_MEET_PATH })).json().brain).toBe('none');
    await none.close();
    expect(said).toEqual(["Hi Sam! I'm waking up, one moment…", "Hi Sam! I'm here, but I need a brain to talk. You can pick one in Settings, under Brain."]);
  });
});
