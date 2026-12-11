import { expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readObsScenes, readObsSceneEnergies, parseObsScenes, parseObsSceneEnergies } from './obsScenes.js';
import { SettingsStore } from './store.js';
import { defaultSettings } from './defaults.js';
import { loadSettings } from './load.js';

it('treats external names as exact data, including prototype names, and rejects invalid presets', () => {
  const names = JSON.parse('{"__proto__":"idle-away","delete system32":"watching-game","<script>":"conversational"}');
  expect(parseObsScenes(names)).toEqual(names);
  expect(readObsScenes(undefined)).toEqual({});
  expect(readObsScenes({ Bad: 'execute' })).toEqual({});
  expect(() => parseObsScenes({ Bad: 'execute' })).toThrow();
  expect(() => parseObsScenes([])).toThrow();
});
it('serializes with other settings writes and survives reload without credentials', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nakama-obs-scene-settings-'));
  const store = new SettingsStore({ ...defaultSettings(), dataDir: dir });
  const writes = [store.saveObsScenes({ BRB: 'idle-away' }), store.saveObsPort(5555), store.update({ theme: 'dark' })];
  try {
    await Promise.all(writes);
    const disk = JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8'));
    expect(disk.obsScenes).toEqual({ BRB: 'idle-away' }); expect(disk.obs.port).toBe(5555);
    expect((await loadSettings(dir)).obsScenes).toEqual(disk.obsScenes);
    expect(disk.obsScenes.password).toBeUndefined();
  } finally {
    await Promise.allSettled(writes);
    await rm(dir, { recursive: true, force: true });
  }
});

it('the energy column: scene names are exact data, and an energy is a name in the body contract`s shape', () => {
  const column = JSON.parse('{"__proto__":"idle","delete system32":"calm","<script>":"hyper"}');
  expect(parseObsSceneEnergies(column)).toEqual(column);
  for (const bad of [{ BRB: 'MOVE energy hyper' }, { BRB: 'Idle' }, { BRB: '' }, { BRB: 7 }, { BRB: null }, { '': 'idle' }, [], null, 'idle']) {
    expect(() => parseObsSceneEnergies(bad)).toThrow();
    expect(readObsSceneEnergies(bad)).toEqual({});
  }
  expect(readObsSceneEnergies(undefined)).toEqual({});
});
it('the energy column is saved through the same queue and leaves the behaviour mapping as it was', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nakama-obs-scene-energies-'));
  // Declared before the `try` so the `finally` can wait for whatever was started, and the folder is always removed.
  const writes: Array<Promise<unknown>> = [];
  try {
    const store = new SettingsStore({ ...defaultSettings(), dataDir: dir });
    writes.push(store.saveObsScenes({ BRB: 'idle-away' }), store.saveObsSceneEnergies({ BRB: 'idle' }), store.saveObsPort(5555));
    await Promise.all(writes);
    const disk = JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8'));
    expect(disk.obsSceneEnergies).toEqual({ BRB: 'idle' });
    expect(disk.obsScenes).toEqual({ BRB: 'idle-away' }); expect(disk.obs.port).toBe(5555);
    expect((await loadSettings(dir)).obsSceneEnergies).toEqual({ BRB: 'idle' });
    expect(() => store.saveObsSceneEnergies({ BRB: 'not a name!' })).toThrow();
    expect(store.get().obsSceneEnergies).toEqual({ BRB: 'idle' });
  } finally {
    await Promise.allSettled(writes);
    await rm(dir, { recursive: true, force: true });
  }
});
