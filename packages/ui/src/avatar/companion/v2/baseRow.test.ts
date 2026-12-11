// `baseRow` (2026-11-19): a kept clip
// that stands for a base-set row under its own name (the dragon's `spin` is the row `tail_chase`) counts as that row.
// The reader keeps the key; asked for by the row's name, the engine and the stage's commands play the kept clip.
// Proved on the labelled fixture, which carries the dragon's own case (`spin` → `tail_chase`).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { clipNamed, readManifest } from '../package/manifestV2.ts';
import { V2Engine } from './engine.ts';
import { V2Commands, type V2CommandHost } from '../../stage/v2/v2Commands.ts';
import type { StageFrame } from '../../stage/space/frame.ts';
import { seededRandom } from '../machine.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the tests bend the raw JSON on purpose
const labelled = (): Record<string, any> => JSON.parse(readFileSync(new URL('../fixtures/winged-quadruped/labelled/companion.json', import.meta.url), 'utf8'));

function engineOf(raw = labelled()): V2Engine {
  const man = readManifest(raw).value!;
  const clips = new Map(man.clips.map((c) => [c.name, new THREE.AnimationClip(c.name, c.frames / c.fps, [])]));
  return new V2Engine(man, clips, new THREE.Object3D(), { random: seededRandom(1), springs: false, patches: false });
}

describe('the reader keeps baseRow', () => {
  it('on the labelled fixture: spin is the row tail_chase; a clip without one has none', () => {
    const r = readManifest(labelled());
    expect(r.reasons).toEqual([]);
    expect(r.value!.clips.find((c) => c.name === 'spin')!.baseRow).toBe('tail_chase');
    expect(r.value!.clips.find((c) => c.name === 'dance_bounce')).not.toHaveProperty('baseRow');
  });

  it('refuses a base row that is a clip of its own, or one two clips share, or one that is no name, saying where', () => {
    const own = labelled();
    own.clips.find((c: { name: string }) => c.name === 'spin').baseRow = 'dance_bounce';
    expect(readManifest(own).reasons).toEqual(["clip 'spin'.baseRow names 'dance_bounce', which is a clip of its own"]);
    const twice = labelled();
    twice.clips.find((c: { name: string }) => c.name === 'look_around').baseRow = 'tail_chase';
    expect(readManifest(twice).reasons).toEqual(["clip 'spin'.baseRow names 'tail_chase', which clip 'look_around' names too"]);
    const shape = labelled();
    shape.clips.find((c: { name: string }) => c.name === 'spin').baseRow = 7;
    expect(readManifest(shape).value).toBeNull();
    expect(readManifest(shape).reasons).toEqual(["clip 'spin'.baseRow is not a name"]);
  });
});

describe('a kept clip answers to its base row', () => {
  const clips = [{ name: 'spin', baseRow: 'tail_chase' }, { name: 'stand' }];

  it('clipNamed: its own name first, then a base row, else null', () => {
    expect(clipNamed(clips, 'spin')).toBe('spin');
    expect(clipNamed(clips, 'tail_chase')).toBe('spin');
    expect(clipNamed(clips, 'stand')).toBe('stand');
    expect(clipNamed(clips, 'zoomies')).toBeNull();
  });

  it('the engine plays spin when asked for tail_chase, and lists the base row with the clip', () => {
    const e = engineOf();
    expect(e.clips.find((c) => c.name === 'spin')).toMatchObject({ baseRow: 'tail_chase' });
    expect(e.play('tail_chase')).toEqual({ ok: true });
    let played = false;
    for (let i = 0; i < 120 && !played; i++) { e.update(1 / 60); played = e.state.clip === 'spin'; }
    expect(played).toBe(true);
    expect(e.play('no_such_row')).toEqual({ ok: false, reason: 'unknown-clip' });
  });

  it('the stage\'s command plays it too (the raw play and the lane\'s clip actions start there)', () => {
    const e = engineOf();
    const host: V2CommandHost = {
      engine: () => e, frame: () => ({ walk: { x: [-2, 2], z: [-0.3, 0.3], taper: 1 } }) as unknown as StageFrame, presence: () => null, away: () => null,
      leave: () => ({ ok: false, reason: 'no-frame' }), comeBack: () => false, energy: () => 'calm', setEnergy: () => ({ ok: true, reason: '' }),
      speaking: () => false, log: () => undefined,
    };
    const r = new V2Commands(host).play('tail_chase');
    expect(r.ok).toBe(true);
    let played = false;
    for (let i = 0; i < 120 && !played; i++) { e.update(1 / 60); played = e.state.clip === 'spin'; }
    expect(played).toBe(true);
  });
});

/** Swap part 2 (Addendum 3, verified on the real packages): each shipped companion's kept clips answer to their row. */
describe('the shipped packages\' baseRow', () => {
  const shipped = (dir: string) => readManifest(JSON.parse(readFileSync(new URL(`../../../../../../library/companions/${dir}/companion.json`, import.meta.url), 'utf8')));
  it.each([
    ['winged-quadruped/dragon', [['spin', 'tail_chase'], ['dance_head_bang', 'dance_head_bop'], ['dance_bounce_pop', 'dance_bounce']]],
    ['ground-quadruped/fox', [['dance_thunder_bounce', 'dance_bounce'], ['dance_spark_shimmy', 'dance_shimmy']]],
  ] as const)('%s: read clean, and asked for by its row, each kept clip plays', (dir, kept) => {
    const r = shipped(dir);
    expect(r.reasons).toEqual([]);
    const clips = r.value!.clips;
    expect(clips.filter((c) => c.baseRow).map((c) => [c.name, c.baseRow])).toEqual(kept.map(([c, row]) => [c, row]));
    for (const [clip, row] of kept) expect(clipNamed(clips, row)).toBe(clip);
  });
});
