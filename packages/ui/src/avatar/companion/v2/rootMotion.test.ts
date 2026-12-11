// Root motion by the clip's own fps: a clip's per-frame `travel` and
// `turn` lists are read at the clip's own frame rate, so a 60 fps move travels and turns what its list says, and the same
// move resampled to 30 fps lands in the same place. The dragon's tracked manifest (V1, 2026-12-07); each clip stands in as an empty
// clip of its own length (root motion comes from the card, not from the bones).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { CompanionManifest, ManifestClip } from '@nakama/contracts/companion';
import { readManifest } from '../package/manifestV2.ts';
import { Body } from './body.ts';

const DRAGON = new URL('../../../../../../library/companions/winged-quadruped/dragon/companion.json', import.meta.url);
const R2D = 180 / Math.PI;

function foxManifest(): CompanionManifest {
  const r = readManifest(JSON.parse(readFileSync(DRAGON, 'utf8')));
  if (!r.value) throw new Error(`the dragon manifest is refused: ${r.reasons.join('; ')}`);
  return r.value;
}

/** The list's own total: the trapezoid sum of a per-frame list (or a steady rate over the clip), per second of clip. */
function listTotal(t: number | number[] | undefined, frames: number, fps: number): number {
  if (!Array.isArray(t)) return (t ?? 0) * frames / fps;
  let s = 0;
  for (let i = 0; i < t.length - 1; i++) s += (t[i]! + t[i + 1]!) / 2;
  return s / fps;
}

/** The same move at half the frame rate: every other frame of its lists, the same seconds. */
function at30(c: ManifestClip): ManifestClip {
  const half = <T,>(t: T): T => (Array.isArray(t) ? t.filter((_, i) => i % 2 === 0) : t) as T;
  return { ...c, fps: 30, frames: c.frames / 2, travel: half(c.travel), ...(c.turn !== undefined ? { turn: half(c.turn) } : {}) };
}

/** Plays one clip from a stand on a fresh body and integrates where it goes: path length (metres) and yaw (degrees). */
function play(man: CompanionManifest, clip: ManifestClip, dt = 1 / 60): { travel: number; turn: number } {
  const meta = new Map(man.clips.map((c) => [c.name, c.name === clip.name ? clip : c]));
  const clips = new Map(man.clips.map((c) => { const m = meta.get(c.name)!; return [c.name, new THREE.AnimationClip(c.name, m.frames / m.fps, [])]; }));
  const node = new THREE.Object3D();
  const body = new Body(man, clips, meta, new THREE.AnimationMixer(node), { node, root: null, random: () => 0.5 });
  body.playClip(clip.name);
  const a = body.actor, yaw0 = a.yaw;
  let travel = 0;
  for (let i = 0; i < 10_000 && body.clipName === clip.name && body.animator.action!.isRunning(); i++) {
    const x = a.x, z = a.z;
    body.step(dt);
    travel += Math.hypot(a.x - x, a.z - z);
  }
  return { travel, turn: (a.yaw - yaw0) * R2D };
}

describe('root motion follows the clip\'s own fps', () => {
  const man = foxManifest();
  const clip = (name: string) => man.clips.find((c) => c.name === name)!;

  it('the dragon carries fourteen 60 fps list clips (the case this test is for)', () => {
    const lists = man.clips.filter((c) => (Array.isArray(c.travel) || Array.isArray(c.turn)) && c.fps === 60);
    expect(lists.length).toBe(14);
  });

  it.each([
    ['turn_left_v2', 0, 90], ['about_right', 0, -180], ['sprint_drift', 1.378, 180], ['pounce_long', 1.066, 0], ['zoomies', 4.767, 0], ['dash', 0.498, 0],
  ] as const)('%s at 60 fps travels and turns what its list says', (name, travel, turn) => {
    const c = clip(name);
    expect(listTotal(c.travel, c.frames, c.fps)).toBeCloseTo(travel, 2);
    expect(listTotal(c.turn, c.frames, c.fps)).toBeCloseTo(turn, 0);
    const got = play(man, c);
    expect(Math.abs(got.travel - travel)).toBeLessThan(0.03);
    expect(Math.abs(got.turn - turn)).toBeLessThan(3);
  });

  it.each(['zoomies', 'dash'] as const)('the proof: %s at 60 fps and at 30 fps travels and turns the same, and what the list says', (name) => {
    const c60 = clip(name), c30 = at30(c60);
    expect(c30.frames / c30.fps).toBe(c60.frames / c60.fps);
    const g60 = play(man, c60), g30 = play(man, c30);
    expect(Math.abs(g60.travel - g30.travel)).toBeLessThan(0.03);
    expect(Math.abs(g60.turn - g30.turn)).toBeLessThan(3);
    expect(Math.abs(g60.travel - listTotal(c60.travel, c60.frames, c60.fps))).toBeLessThan(0.03);
    expect(Math.abs(g60.turn - listTotal(c60.turn, c60.frames, c60.fps))).toBeLessThan(3);
    console.log(`[proof] ${name}: list ${listTotal(c60.travel, c60.frames, c60.fps).toFixed(3)} m ${listTotal(c60.turn, c60.frames, c60.fps).toFixed(1)}°; 60 fps ${g60.travel.toFixed(3)} m ${g60.turn.toFixed(1)}°; 30 fps ${g30.travel.toFixed(3)} m ${g30.turn.toFixed(1)}°`);
  });

  it('a 30 fps clip is read as before (its list at 30 frames a second)', () => {
    const c = at30(clip('sprint_drift'));
    const got = play(man, c);
    expect(Math.abs(got.travel - listTotal(c.travel, c.frames, c.fps))).toBeLessThan(0.03);
    expect(Math.abs(got.turn - listTotal(c.turn, c.frames, c.fps))).toBeLessThan(3);
  });

  it('the leash\'s look-ahead reads the 60 fps list to its end: a dash that ends past the strip would leave', () => {
    const c = clip('dash'), meta = new Map(man.clips.map((m) => [m.name, m]));
    const clips = new Map(man.clips.map((m) => [m.name, new THREE.AnimationClip(m.name, m.frames / m.fps, [])]));
    const node = new THREE.Object3D();
    const body = new Body(man, clips, meta, new THREE.AnimationMixer(node), { node, root: null, random: () => 0.5 });
    body.playClip(man.base);
    // Facing +z from the centre: a strip that ends 0.35 m ahead holds half the dash (~0.25 m by the 30 fps misread), not all of it (0.50 m).
    body.roam = { x: [-1, 1], z: [-0.35, 0.35], taper: 1 };
    expect(listTotal(c.travel, c.frames, c.fps)).toBeGreaterThan(0.35);
    expect(body.wouldLeave('dash')).toBe(true);
    body.roam = { x: [-1, 1], z: [-0.6, 0.6], taper: 1 };
    expect(body.wouldLeave('dash')).toBe(false);
  });
});
