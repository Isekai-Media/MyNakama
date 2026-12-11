import { expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SettingsStore } from '../../settings/store.js';
import { defaultSettings } from '../../settings/defaults.js';
import { obsScenesRoutes } from './obsScenes.js';
import { ObsScenes } from '../../stream/obs/sceneSubscription.js';

it('reads unknown, saves validated mappings, leaves a failed save unchanged, owns shutdown', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nakama-obs-scene-route-'));
  const settings = new SettingsStore({ ...defaultSettings(), dataDir: dir });
  const publish = vi.fn(), connection = vi.fn();
  const scenes = new ObsScenes({ connection, enabled: () => false, mapping: () => settings.get().obsScenes, publish, logUnmapped: vi.fn() });
  const stop = vi.spyOn(scenes, 'stop'), app = Fastify();
  try {
    await obsScenesRoutes(app, { scenes, settings });
    expect((await app.inject('/api/obs/scene')).json()).toMatchObject({ state: 'unknown', behaviour: 'default' });
    const good = await app.inject({ method: 'PUT', url: '/api/obs/scenes', payload: { '<script>': 'conversational' } });
    expect(good.statusCode).toBe(200); expect(good.json().mapping).toEqual({ '<script>': 'conversational' });
    const bad = await app.inject({ method: 'PUT', url: '/api/obs/scenes', payload: { BRB: 'shell' } });
    expect(bad.statusCode).toBe(400); expect(settings.get().obsScenes).toEqual({ '<script>': 'conversational' });
    expect(publish).toHaveBeenCalledTimes(1); expect(connection).not.toHaveBeenCalled();
  } finally {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
  expect(stop).toHaveBeenCalledOnce();
});

it('saves a validated energy column, answers the status snapshot, and leaves a failed save unchanged', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nakama-obs-scene-energy-route-'));
  const settings = new SettingsStore({ ...defaultSettings(), dataDir: dir });
  const publish = vi.fn();
  const scenes = new ObsScenes({ connection: vi.fn(), enabled: () => false, mapping: () => settings.get().obsScenes, energies: () => settings.get().obsSceneEnergies, publish, logUnmapped: vi.fn() });
  const app = Fastify();
  try {
    await obsScenesRoutes(app, { scenes, settings });
    expect((await app.inject('/api/obs/scene')).json()).toMatchObject({ state: 'unknown', live: false, recording: false, energies: {} });
    const good = await app.inject({ method: 'PUT', url: '/api/obs/scene-energies', payload: { BRB: 'idle' } });
    expect(good.statusCode).toBe(200); expect(good.json()).toMatchObject({ state: 'unknown', energies: { BRB: 'idle' }, mapping: {} });
    const bad = await app.inject({ method: 'PUT', url: '/api/obs/scene-energies', payload: { BRB: 'MOVE place left' } });
    expect(bad.statusCode).toBe(400); expect(settings.get().obsSceneEnergies).toEqual({ BRB: 'idle' });
    expect(publish).toHaveBeenCalledTimes(1);
    // The route table holds nothing that changes OBS: one read and the two saves of Nakama's own settings.
    expect(app.printRoutes({ commonPrefix: false })).not.toMatch(/POST|DELETE|PATCH/);
  } finally {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});

it('answers any scene\'s sources for the Studio, and a refusal with its problem kind, never a 500', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nakama-obs-scene-sources-route-'));
  const settings = new SettingsStore({ ...defaultSettings(), dataDir: dir });
  const scenes = new ObsScenes({ connection: vi.fn(), enabled: () => false, mapping: () => ({}), publish: vi.fn(), logUnmapped: vi.fn() });
  const list = { scene: 'Gaming', canvas: { w: 1920, h: 1080 }, sources: [{ id: 3, name: '<img src=x>', rect: { x: 1, y: 2, w: 3, h: 4 }, visible: true }] };
  const sourcesOf = vi.spyOn(scenes, 'sourcesOf');
  const app = Fastify();
  try {
    await obsScenesRoutes(app, { scenes, settings });
    sourcesOf.mockResolvedValueOnce(list);
    const ok = await app.inject('/api/obs/scene-sources?scene=Gaming');
    expect(ok.statusCode).toBe(200); expect(ok.json()).toEqual(list); expect(sourcesOf).toHaveBeenLastCalledWith('Gaming');
    // The real observer, not connected: the reader's own problem kind.
    const off = await app.inject('/api/obs/scene-sources?scene=Gaming');
    expect(off.statusCode).toBe(503); expect(off.json()).toEqual({ problem: 'unreachable' });
    sourcesOf.mockResolvedValueOnce({ problem: 'unknown-scene' });
    const unknown = await app.inject(`/api/obs/scene-sources?scene=${encodeURIComponent('../../etc')}`);
    expect(unknown.statusCode).toBe(404); expect(unknown.json()).toEqual({ problem: 'unknown-scene' });
    sourcesOf.mockClear();
    for (const url of ['/api/obs/scene-sources', '/api/obs/scene-sources?scene=', `/api/obs/scene-sources?scene=${'x'.repeat(513)}`]) {
      const bad = await app.inject(url);
      expect(bad.statusCode).toBe(400); expect(bad.json()).toEqual({ problem: 'unknown-scene' });
    }
    expect(sourcesOf).not.toHaveBeenCalled();
    sourcesOf.mockRejectedValueOnce(new Error('boom'));
    const thrown = await app.inject('/api/obs/scene-sources?scene=Gaming');
    expect(thrown.statusCode).toBe(503); expect(thrown.json()).toEqual({ problem: 'unreachable' });
  } finally {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});
