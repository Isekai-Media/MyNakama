// Swap part 1, the proof of the prepare half: the labelled fixture package goes through the real importer
// (scripts/companion/import-companion.mjs) into a %TEMP% library, and the engine loads what landed: the reader keeps set, role,
// canFly and the spring profile, the stage gives the body flight, and the springs build from the profile as written.
// No big GLB: one tiny real glTF, written here at the size the manifest states, is laid in for every file it names.
// (It once borrowed library/props/floor_cushion/prop.glb, which the library move left untracked: a public clone has no
// prop.glb, so the filler is made in the test and nothing is read from library/.)
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLIP_ROLES, CLIP_SETS, companionCanFly, type CompanionManifest } from '@nakama/contracts/companion';
import { readFamily, readManifest } from './package/manifestV2.ts';
import { Springs } from './v2/springs.ts';
import { V2Commands, type V2CommandHost } from '../stage/v2/v2Commands.ts';
import type { CompanionEngine } from './v2/engine.ts';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Animator } from './v2/animator.ts';
import { SWAY_JOINT, SWAY_SECONDS, swayAngle, swayGlb } from './mixedFps.testkit.ts';

interface Importer {
  importCompanion(o: { ref: string; source: string; out: string }): Promise<{ id: string; family: string; files: { rel: string }[]; labelWords?: string[] }>;
  CLIP_SETS: string[];
  CLIP_ROLES: string[];
}
const IMPORTER = fileURLToPath(new URL('../../../../../scripts/companion/import-companion.mjs', import.meta.url));
const FIXTURE = fileURLToPath(new URL('./fixtures/winged-quadruped/', import.meta.url));
const GLB_HEADER_BYTES = 12;
const GLB_CHUNK_HEADER_BYTES = 8;

/**
 * A real binary glTF 2.0 (one empty node in one scene) of exactly `bytes` bytes: the JSON chunk is padded with
 * spaces, which glTF allows as JSON whitespace. The importer checks the model against the size the manifest states.
 */
function tinyGlb(bytes: number): Uint8Array {
  const json = new TextEncoder().encode(JSON.stringify({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'filler' }] }));
  const chunk = bytes - GLB_HEADER_BYTES - GLB_CHUNK_HEADER_BYTES;
  if (chunk < json.length || chunk % 4 !== 0) throw new Error(`no tiny glTF of ${bytes} bytes`);
  const out = new Uint8Array(bytes).fill(0x20);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true); // 'glTF'
  view.setUint32(4, 2, true);
  view.setUint32(8, bytes, true);
  view.setUint32(12, chunk, true);
  view.setUint32(16, 0x4e4f534a, true); // JSON
  out.set(json, GLB_HEADER_BYTES + GLB_CHUNK_HEADER_BYTES);
  return out;
}
const TINY_CLIP_BYTES = 128;

let base = '';
let imp: Importer;
let landed: Record<string, any>;
let result: Awaited<ReturnType<Importer['importCompanion']>>;

beforeAll(async () => {
  imp = (await import(/* @vite-ignore */ IMPORTER)) as Importer;
  base = mkdtempSync(join(tmpdir(), 'remove-d3-fixture-'));
  // A source library, as the authoring pipeline lays a companion out: family.json one folder up, the manifest, and every file it names.
  const home = join(base, 'source', 'companions', 'winged-quadruped', 'labelled');
  mkdirSync(home, { recursive: true });
  copyFileSync(join(FIXTURE, 'family.json'), join(home, '..', 'family.json'));
  copyFileSync(join(FIXTURE, 'labelled', 'companion.json'), join(home, 'companion.json'));
  const man = JSON.parse(readFileSync(join(home, 'companion.json'), 'utf8'));
  for (const rel of [man.model.file, ...man.clips.map((c: { file: string }) => c.file)]) {
    mkdirSync(dirname(join(home, rel)), { recursive: true });
    writeFileSync(join(home, rel), tinyGlb(rel === man.model.file ? man.model.bytes : TINY_CLIP_BYTES));
  }
  // Addendum 2: the two bakes of one motion, 30 and 60 fps, are real animated GLBs (written here, nothing in library/).
  for (const [clip, fps] of [['sway_30', 30], ['sway_60', 60]] as const) writeFileSync(join(home, 'clips', `${clip}.glb`), swayGlb(clip, fps));
  result = await imp.importCompanion({ ref: 'winged-quadruped/labelled', source: join(base, 'source'), out: join(base, 'nakama', 'companions') });
  landed = JSON.parse(readFileSync(join(base, 'nakama', 'companions', 'winged-quadruped', 'labelled', 'companion.json'), 'utf8'));
});
afterAll(() => { if (base) rmSync(base, { recursive: true, force: true }); });

describe('the labelled fixture through the real importer', () => {
  it('the filler laid in for the model is a real glTF the loader reads', async () => {
    const b = readFileSync(join(base, 'nakama', 'companions', 'winged-quadruped', 'labelled', landed.model.file));
    const g = await new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, '');
    expect(g.scene.getObjectByName('filler')).toBeDefined();
  });
  it('the importer holds the base set\'s lists exactly as the contract does', () => {
    expect(imp.CLIP_SETS).toEqual([...CLIP_SETS]);
    expect(imp.CLIP_ROLES).toEqual([...CLIP_ROLES]);
  });
  it('lands the manifest byte for byte, the model at its stated size and every clip, with no label word to report', () => {
    expect(result.id).toBe('labelled');
    expect(result.labelWords).toBeUndefined();
    expect(landed).toEqual(JSON.parse(readFileSync(join(FIXTURE, 'labelled', 'companion.json'), 'utf8')));
    expect(statSync(join(base, 'nakama', 'companions', 'winged-quadruped', 'labelled', landed.model.file)).size).toBe(landed.model.bytes);
    expect(result.files.map((f) => f.rel).filter((r) => r.includes('/clips/'))).toHaveLength(landed.clips.length);
  });
});

describe('the engine loads what landed', () => {
  const read = (): CompanionManifest => { const r = readManifest(landed); if (!r.value) throw new Error(r.reasons.join('; ')); return r.value; };

  it('the reader keeps every clip\'s set and role, canFly, and the spring profile', () => {
    const m = read();
    expect(m.clips.map((c) => [c.name, c.set, c.role])).toEqual(landed.clips.map((c: { name: string; set: string; role: string }) => [c.name, c.set, c.role]));
    expect(m.canFly).toBe(true);
    expect(companionCanFly(m)).toBe(true);
    expect(m.springs).toEqual(landed.springs);
    expect(readFamily(JSON.parse(readFileSync(join(base, 'nakama', 'companions', 'winged-quadruped', 'family.json'), 'utf8'))).reasons).toEqual([]);
  });

  it('the stage gives it the flier\'s body: it walks, flies, hovers and lands', () => {
    const man = read();
    const engine = { man, clips: man.clips.map((c) => ({ name: c.name, kind: c.kind, loop: c.loop })) } as unknown as CompanionEngine;
    const host = { engine: () => engine, frame: () => null, presence: () => null, away: () => 'home', log: () => undefined } as unknown as V2CommandHost;
    expect(new V2Commands(host).moveHost().body()).toEqual({ walk: true, fly: true, hover: true, land: true });
  });

  it('the springs build from its profile on its family\'s joints, every value as written, and settle finite', () => {
    const man = read();
    const fam = readFamily(JSON.parse(readFileSync(join(base, 'nakama', 'companions', 'winged-quadruped', 'family.json'), 'utf8'))).value!;
    const body = new THREE.Object3D();
    const bones: Record<string, THREE.Object3D> = {};
    for (const j of fam.joints) { const b = new THREE.Bone(); b.position.set(0, j.parent ? 0.05 : 0, j.parent ? -0.05 : 0); bones[j.name] = b; (j.parent ? bones[j.parent]! : body).add(b); }
    body.updateMatrixWorld(true);
    const springs = new Springs(man.springs!, bones, body);
    const [tail, ear] = springs.chains;
    expect(tail!.joints.map((j) => j.stiffness)).toEqual([2.6, 1.8, 1.2]);
    expect(tail!.joints.map((j) => j.limit)).toEqual([12, 20, 30]);
    expect(ear!.joints.map((j) => [j.stiffness, j.drag, j.limit])).toEqual([[3.2, 0.3, 25]]);
    for (let f = 0; f < 240; f++) { body.position.x = Math.sin(f * 0.25) * 0.3; body.updateMatrixWorld(true); springs.step(1 / 60); }
    for (const j of [...tail!.joints, ...ear!.joints]) expect(Number.isFinite(j.tail.x + j.tail.y + j.tail.z)).toBe(true);
  });
});

/**
 * Addendum 2 (2026-11-19): the new dragon mixes kept 30 fps clips with new 60 fps bakes. A clip plays by time,
 * never by frame count. Proven on the two bakes of one sway as they landed through the importer, played by the v2
 * engine's own player (`v2/animator.ts`, one THREE mixer). POSE_TOLERANCE_RAD: the most a LINEAR 30 fps bake of the
 * sway can differ from the motion between its keys, (1/30)^2 / 8 * max|angle''| = 0.0011 rad, with float room.
 */
const POSE_TOLERANCE_RAD = 0.002;

describe('a 30 fps clip and a 60 fps clip of one motion play alike', () => {
  type Rig = { scene: THREE.Object3D; clip: THREE.AnimationClip };
  const landedClip = async (name: string): Promise<Rig> => {
    const b = readFileSync(join(base, 'nakama', 'companions', 'winged-quadruped', 'labelled', 'clips', `${name}.glb`));
    const g = await new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, '');
    return { scene: g.scene, clip: g.animations[0]! };
  };
  const angleOf = (scene: THREE.Object3D): number => { const q = scene.getObjectByName(SWAY_JOINT)!.quaternion; return 2 * Math.atan2(q.z, q.w); };
  const metaOf = () => new Map(readManifest(landed).value!.clips.map((c) => [c.name, c]));
  const wrap = (t: number) => t % SWAY_SECONDS;

  it('same speed: both last the same seconds, by their keys and by their manifest rows, and sample the same pose at the same time', async () => {
    const [a, b] = [await landedClip('sway_30'), await landedClip('sway_60')];
    expect(a.clip.duration).toBeCloseTo(SWAY_SECONDS, 6);
    expect(b.clip.duration).toBeCloseTo(SWAY_SECONDS, 6);
    const meta = metaOf();
    expect(meta.get('sway_30')!.frames / meta.get('sway_30')!.fps).toBe(SWAY_SECONDS);
    expect(meta.get('sway_60')!.frames / meta.get('sway_60')!.fps).toBe(SWAY_SECONDS);
    const ma = new THREE.AnimationMixer(a.scene), mb = new THREE.AnimationMixer(b.scene);
    ma.clipAction(a.clip).play(); mb.clipAction(b.clip).play();
    let worst = 0;
    for (const t of [0, 0.1, 0.37, 0.5, 1.013, 1.5, 1.9, 2.37, 3.71]) {
      ma.setTime(t); mb.setTime(t);
      const d = Math.abs(angleOf(a.scene) - angleOf(b.scene));
      worst = Math.max(worst, d);
      expect(d, `t ${t}`).toBeLessThanOrEqual(POSE_TOLERANCE_RAD);
      expect(Math.abs(angleOf(b.scene) - swayAngle(wrap(t))), `t ${t} vs the motion`).toBeLessThanOrEqual(POSE_TOLERANCE_RAD);
    }
    console.info(`[mixed fps] same speed: worst 30 vs 60 pose difference ${worst.toExponential(2)} rad (tolerance ${POSE_TOLERANCE_RAD})`);
  });

  it.each([
    ['60 Hz', [1 / 60]],
    ['an uneven pattern (60, 144, 30, 90 Hz and two odd steps)', [1 / 60, 1 / 144, 1 / 30, 0.011, 0.023, 1 / 90]],
  ])('no stutter on the 30 fps clip, stepped at %s: every frame is between keys on the motion, never held', async (_what, pattern) => {
    const { scene, clip } = await landedClip('sway_30');
    const player = new Animator(new THREE.AnimationMixer(scene), metaOf(), { sync: false, ease: false, seam: false });
    player.play(clip, { fade: 0, loop: true });
    let t = 0, prev = angleOf(scene), held = 0, betweenKeys = 0, worst = 0;
    for (let i = 0; t < 2 * SWAY_SECONDS; i++) {
      const dt = pattern[i % pattern.length]!;
      const before = t;
      player.advance(dt);
      t += dt;
      const a = angleOf(scene);
      worst = Math.max(worst, Math.abs(a - swayAngle(wrap(t))));
      // Two display frames inside one 1/30 s key interval: a held pose would read the same angle twice.
      if (Math.floor(before * 30) === Math.floor(t * 30)) betweenKeys++;
      if (Math.abs(swayAngle(wrap(t)) - swayAngle(wrap(before))) > 1e-4 && Math.abs(a - prev) < 1e-7) held++;
      prev = a;
    }
    expect(worst).toBeLessThanOrEqual(POSE_TOLERANCE_RAD);
    expect(betweenKeys).toBeGreaterThan(0);
    expect(held).toBe(0);
    console.info(`[mixed fps] no stutter (${_what}): worst off-motion ${worst.toExponential(2)} rad, ${betweenKeys} frames fell inside a key interval, ${held} held`);
  });

  it.each([['sway_30', 'sway_60'], ['sway_60', 'sway_30']])('clean transition %s → %s: continuous weights, the pose the weighted blend of the two, no jump at the seam', async (from, to) => {
    for (const ease of [false, true]) {
      const [a, b] = [await landedClip(from), await landedClip(to)];
      const scene = a.scene; // one skeleton, both clips bind to it by joint name
      const player = new Animator(new THREE.AnimationMixer(scene), metaOf(), { sync: false, ease, seam: false });
      const FADE = 0.25, DT = 1 / 60;
      player.play(a.clip, { fade: 0, loop: true });
      for (let i = 0; i < 42; i++) player.advance(DT); // 0.7 s in: a phase far from the next clip's start
      const prevAction = player.action!;
      const tPrev0 = 42 * DT;
      player.play(b.clip, { fade: FADE, loop: true });
      const nextAction = player.action!;
      let lastW = 0, worstStep = 0, worstBlend = 0, lastAngle = angleOf(scene), worstJump = 0;
      for (let i = 1; i <= 30; i++) {
        player.advance(DT);
        const wp = prevAction.isRunning() ? prevAction.getEffectiveWeight() : 0, wn = nextAction.getEffectiveWeight();
        if (i * DT < FADE - 1e-9) expect(wp + wn, `ease ${ease}, frame ${i}`).toBeCloseTo(1, 6);
        worstStep = Math.max(worstStep, Math.abs(wn - lastW));
        lastW = wn;
        const ap = swayAngle(wrap(tPrev0 + i * DT)), an = swayAngle(wrap(i * DT));
        const expected = wp + wn > 0 ? (wp * ap + wn * an) / (wp + wn) : an;
        const got = angleOf(scene);
        worstBlend = Math.max(worstBlend, Math.abs(got - expected));
        worstJump = Math.max(worstJump, Math.abs(got - lastAngle));
        lastAngle = got;
      }
      // Linear: 1/15 a frame; eased (smoothstep): at most 1.5 times that.
      expect(worstStep, `ease ${ease}`).toBeLessThanOrEqual((DT / FADE) * (ease ? 1.5 : 1) + 1e-6);
      expect(lastW).toBe(1);
      expect(worstBlend, `ease ${ease}`).toBeLessThanOrEqual(POSE_TOLERANCE_RAD);
      // The cut with no fade would jump by the two clips' whole difference at the seam; the fade spreads it.
      const cut = Math.abs(swayAngle(wrap(tPrev0)) - swayAngle(0));
      expect(worstJump, `ease ${ease}`).toBeLessThan(cut / 3);
      console.info(`[mixed fps] ${from} -> ${to} (ease ${ease}): weight step <= ${worstStep.toFixed(4)}, blend error ${worstBlend.toExponential(2)} rad, largest frame-to-frame move ${worstJump.toFixed(4)} rad vs a cut's ${cut.toFixed(4)} rad`);
    }
  });
});
