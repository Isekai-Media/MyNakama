/**
 * The Movement tab's filter (energy and range on top as filters). An energy's list is exactly what
 * the body draws on: the shipped companions are checked against the engine's own `energyTour`, run many times, and a
 * labelled manifest (the base set) is read by its `set` labels. Since swap part 2 every shipped companion is labelled, so
 * the shipped three are pinned on the label path. The unlabelled fallbacks stay pinned off the shipped list: the mood
 * pools on a small fixture (`fixtures/moods-companion.json`), and the authored cycle on the shipped Fox with its
 * labels and its pools taken out.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readManifest } from '../avatar/companion/package/manifestV2.ts';
import { energyTour } from '../avatar/companion/v2/moods.ts';
import { energyMoves, LEVEL_ENERGIES } from './energyMoves.ts';

const LIBRARY = fileURLToPath(new URL('../../../../library/companions/', import.meta.url));
const shipped = (path: string): unknown => JSON.parse(readFileSync(`${LIBRARY}${path}/companion.json`, 'utf8'));
/** The companions in `library/companions`, by hand: a companion that comes back labelled is pinned on the label path. */
const SHIPPED = ['ground-quadruped/fox', 'winged-quadruped/dragon'] as const;
/** The one shipped flier. */
const FLIER = 'winged-quadruped/dragon';
/** The unlabelled companion with mood pools, beside this file. */
const MOODS_FIXTURE = 'fixtures/moods-companion.json';
const moodsFixture = (): unknown => JSON.parse(readFileSync(fileURLToPath(new URL(MOODS_FIXTURE, import.meta.url)), 'utf8'));
const read = (path: string): unknown => (path === MOODS_FIXTURE ? moodsFixture() : shipped(path));

/** Every `<family>/<companion>` folder under the library that holds a companion.json. */
function onDisk(): string[] {
  const out: string[] = [];
  for (const fam of readdirSync(LIBRARY, { withFileTypes: true })) {
    if (!fam.isDirectory()) continue;
    for (const c of readdirSync(`${LIBRARY}${fam.name}`, { withFileTypes: true })) {
      if (c.isDirectory() && existsSync(`${LIBRARY}${fam.name}/${c.name}/companion.json`)) out.push(`${fam.name}/${c.name}`);
    }
  }
  return out.sort();
}

it('the shipped list is exactly the companions in library/companions: its index and its folders', () => {
  const index = JSON.parse(readFileSync(`${LIBRARY}index.json`, 'utf8')) as { companions: Array<{ path: string }> };
  expect([...SHIPPED].sort()).toEqual(index.companions.map((c) => c.path).sort());
  expect([...SHIPPED].sort()).toEqual(onDisk());
});

/** A seeded draw, so a run is the same every time. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

describe('the fallback: a companion with no labels lists what its energy tour draws on', () => {
  for (const path of [MOODS_FIXTURE]) {
    it(`${path}: every energy's list is exactly the clips energyTour plays`, () => {
      const raw = read(path);
      const { value: man, reasons } = readManifest(raw);
      expect(reasons, path).toEqual([]);
      expect(man).not.toBeNull();
      for (const energy of LEVEL_ENERGIES) {
        const listed = energyMoves(raw, energy, 'everywhere');
        expect(listed?.by).not.toBe('labels');
        const played = new Set<string>();
        for (let seed = 1; seed <= 60; seed++) for (const [clip] of energyTour(man!, energy, seeded(seed))) played.add(clip);
        expect([...played].sort(), `${path} ${energy}`).toEqual([...listed!.names].sort());
      }
    });
  }

  it('no labels and no moods (the shipped Fox with both taken out): Calm, Lively and Hyper are its authored day; Idle is its idle, rest and sleep loops', () => {
    const fox = shipped('ground-quadruped/fox') as { moods?: unknown; clips: Array<{ set?: unknown }> };
    const { moods: _moods, ...bare } = fox;
    const raw = { ...bare, clips: fox.clips.map(({ set: _set, ...c }) => c) } as unknown as { cycle: { idle: string; tour: Array<[string]> } };
    const { value: man, reasons } = readManifest(raw);
    expect(reasons).toEqual([]);
    for (const energy of LEVEL_ENERGIES) {
      const played = new Set<string>();
      for (let seed = 1; seed <= 60; seed++) for (const [clip] of energyTour(man!, energy, seeded(seed))) played.add(clip);
      expect([...played].sort(), energy).toEqual([...energyMoves(raw, energy, 'everywhere')!.names].sort());
    }
    const calm = energyMoves(raw, 'calm', 'everywhere')!;
    expect(calm.by).toBe('cycle');
    expect([...energyMoves(raw, 'hyper', 'everywhere')!.names].sort()).toEqual([...calm.names].sort());
    expect([...calm.names].sort()).toEqual([...new Set(raw.cycle.tour.map((s) => s[0]))].sort());
    expect(energyMoves(raw, 'idle', 'everywhere')!.names.has(raw.cycle.idle)).toBe(true);
  });

  it('a companion with mood pools (the fixture): each energy draws on its own pool, so Idle is not Hyper', () => {
    const raw = moodsFixture();
    const idle = energyMoves(raw, 'idle', 'everywhere')!, hyper = energyMoves(raw, 'hyper', 'everywhere')!;
    expect(idle.by).toBe('moods');
    expect([...idle.names].sort()).not.toEqual([...hyper.names].sort());
  });

  it('the range narrows an unlabelled list as it narrows the tour (the base set): under Ground no lifted clip; Air keeps the pool', () => {
    const raw = moodsFixture();
    expect((raw as { locomotion: { flight: unknown } }).locomotion.flight, 'the fixture flies, so air is a real range').toBeTruthy();
    const man = readManifest(raw).value!, lifted = new Set(man.clips.filter((c) => c.lift).map((c) => c.name));
    expect(lifted.size, 'the fixture has lifted clips').toBeGreaterThan(0);
    for (const energy of LEVEL_ENERGIES) {
      const all = [...energyMoves(raw, energy, 'everywhere')!.names].sort();
      const ground = [...energyMoves(raw, energy, 'ground')!.names];
      expect(ground.filter((n) => lifted.has(n)), `${energy} ground`).toEqual([]);
      expect(ground.every((n) => all.includes(n))).toBe(true);
      const played = new Set<string>();
      for (let seed = 1; seed <= 60; seed++) for (const [clip] of energyTour(man, energy, seeded(seed), 'ground')) played.add(clip);
      expect([...played].sort(), `${energy}: the list is what the ground tour plays`).toEqual([...ground].sort());
      expect([...energyMoves(raw, energy, 'air')!.names].sort()).toEqual(all);
    }
  });
});

describe('the label path: a manifest whose clips carry the base set\'s `set` labels', () => {
  const clip = (name: string, set?: string) => ({ name, ...(set ? { set } : {}) });
  const labelled = (flight: boolean) => ({
    manifest: 2,
    locomotion: flight ? { flight: { clip: 'fly' } } : {},
    clips: [clip('sleep', 'idle'), clip('walk', 'calm'), clip('run', 'lively'), clip('zoomies', 'hyper'), clip('fly', 'flying'), clip('fire', 'special'), clip('ball_push')],
  });
  const names = (raw: unknown, energy: (typeof LEVEL_ENERGIES)[number], range: 'everywhere' | 'ground' | 'air' = 'everywhere') => [...energyMoves(raw, energy, range)!.names].sort();

  it('each energy takes its own set and every calmer one, with no code change for a new companion', () => {
    expect(energyMoves(labelled(false), 'calm', 'everywhere')!.by).toBe('labels');
    expect(names(labelled(false), 'idle')).toEqual(['sleep']);
    expect(names(labelled(false), 'calm')).toEqual(['sleep', 'walk']);
    expect(names(labelled(false), 'lively')).toEqual(['run', 'sleep', 'walk']);
    expect(names(labelled(false), 'hyper')).toEqual(['run', 'sleep', 'walk', 'zoomies']);
  });

  it('flying rows only for a companion that can fly, and never on the ground; specials and unlabelled clips never', () => {
    expect(names(labelled(true), 'calm')).toEqual(['fly', 'sleep', 'walk']);
    expect(names(labelled(true), 'calm', 'ground')).toEqual(['sleep', 'walk']);
    expect(names(labelled(false), 'hyper', 'air')).not.toContain('fly');
    for (const e of LEVEL_ENERGIES) expect(names(labelled(true), e)).not.toContain('fire');
    for (const e of LEVEL_ENERGIES) expect(names(labelled(true), e)).not.toContain('ball_push');
  });

  it('"can it fly" is the one rule (`companionCanFly`): a `flight` that is no flight block keeps the flying rows out', () => {
    const odd = (flight: unknown) => ({ ...labelled(false), locomotion: { flight } });
    for (const flight of [true, 'fly', 1, ['fly']]) expect(names(odd(flight), 'calm'), String(flight)).toEqual(['sleep', 'walk']);
    expect(names(odd({ clip: 'fly' }), 'calm')).toEqual(['fly', 'sleep', 'walk']);
  });
});

/** Swap part 2: the three official companions, each read by its own `set` labels (the base set). */
describe('the shipped companions, on the label path', () => {
  const ORDER = LEVEL_ENERGIES as readonly string[];
  for (const path of SHIPPED) {
    it(`${path}: every clip is labelled, and each energy lists its own set, every calmer one and, for a flier, the flying rows`, () => {
      const raw = shipped(path) as { clips: Array<{ name: string; set?: string }> };
      expect(readManifest(raw).reasons, path).toEqual([]);
      expect(raw.clips.filter((c) => typeof c.set !== 'string').map((c) => c.name), 'unlabelled clips').toEqual([]);
      const flies = path === FLIER;
      for (const energy of LEVEL_ENERGIES) {
        const listed = energyMoves(raw, energy, 'everywhere')!;
        expect(listed.by).toBe('labels');
        const want = raw.clips.filter((c) => (ORDER.indexOf(c.set!) >= 0 && ORDER.indexOf(c.set!) <= ORDER.indexOf(energy)) || (flies && c.set === 'flying')).map((c) => c.name);
        expect([...listed.names].sort(), `${path} ${energy}`).toEqual([...new Set(want)].sort());
        const ground = [...energyMoves(raw, energy, 'ground')!.names];
        expect(ground.some((n) => raw.clips.find((c) => c.name === n)?.set === 'flying'), `${path} ${energy} ground`).toBe(false);
      }
      const hyper = [...energyMoves(raw, 'hyper', 'everywhere')!.names];
      expect(hyper.some((n) => raw.clips.find((c) => c.name === n)?.set === 'flying')).toBe(flies);
      expect(hyper.some((n) => raw.clips.find((c) => c.name === n)?.set === 'special')).toBe(false);
    });
  }
});

it('a file that is no companion manifest gives no list, so the tab shows every move', () => {
  expect(energyMoves(null, 'calm', 'everywhere')).toBeNull();
  expect(energyMoves({ manifest: 2, clips: 'nope' }, 'calm', 'everywhere')).toBeNull();
});
