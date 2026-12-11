// The OBS marks' headless proof kit (slice C and its fix round 1): the real D3
// dragon (a flier) or the fox (a ground body) on the OBS environment's stage, a fake scene handed in the way slice B
// hands it (`setMarkedSources`), the skill lines a brain writes, and every bone of every frame checked against rects.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as THREE from 'three';
import { SKILL_BOOK, resolveSkill, takeSkill } from '@nakama/contracts/skillBook';
import type { MoveRequest } from '@nakama/contracts/body';
import type { StageMarkedSources } from '@nakama/contracts/settings';
import { obsPresenter } from '../presenters/obsPresenter.ts';
import { StageHost } from './stageHost.ts';
import { V2Engine } from '../../companion/v2/engine.ts';
import { foxClips, foxSkeleton } from '../../companion/v2/testkit.ts';
import { seededRandom } from '../../companion/machine.ts';
import { readManifest } from '../../companion/package/manifestV2.ts';
import { project, type StageFrame } from '../space/frame.ts';
import { readMarks, type PictureRect } from '../v2/obsMarks.ts';

const WORLD = JSON.parse(readFileSync(new URL('../../../../../../library/worlds/obs_stage_facecam/scene.json', import.meta.url), 'utf8'));
export const FPS = 60;
/** The overlay's picture at 1440p; the streamer's OBS canvas at 1080p (the rects are mapped by the canvas they carry). */
export const PICTURE = { widthPx: 2560, heightPx: 1440 };
export const BOX = { name: 'Alert Box', mark: 'obstacle' as const, rect: { x: 560, y: 900, w: 160, h: 160 } };
export const FACE_CAM = { name: 'Face Cam', mark: 'perch' as const, rect: { x: 1408, y: 778, w: 480, h: 270 } };
export const scene = (marked: StageMarkedSources['marked']): StageMarkedSources => ({ scene: 'Gaming', canvas: { w: 1920, h: 1080 }, marked });
export const MARKED: StageMarkedSources = scene([BOX, FACE_CAM]);

const DRAGON_DIR = new URL('../../../../../../library/companions/winged-quadruped/dragon/', import.meta.url);
/** The dragon is installed under this id again since swap part 2 (1.3.0): a test that flies it runs only while it is installed. */
export const dragonPresent = existsSync(new URL('companion.json', DRAGON_DIR));
const glb = async (url: URL) => { const b = readFileSync(url); return new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, ''); };
async function dragon() {
  const man = readManifest(JSON.parse(readFileSync(new URL('companion.json', DRAGON_DIR), 'utf8'))).value!;
  const clips = new Map<string, THREE.AnimationClip>();
  await Promise.all(man.clips.map(async (c) => { const clip = (await glb(new URL(c.file, DRAGON_DIR))).animations[0]!; clip.name = c.name; clips.set(c.name, clip); }));
  const first = readdirSync(new URL('clips/', DRAGON_DIR)).sort()[0]!;
  return { man, clips, skeleton: (await glb(new URL(`clips/${first}`, DRAGON_DIR))).scene };
}
/** The stage, the engine and its skeleton; `logs` collects the stage's log lines. */
export const stage = async (body: 'dragon' | 'fox', marked: StageMarkedSources = MARKED) => {
  const logs: string[] = [];
  const host = new StageHost(obsPresenter(WORLD), new THREE.Object3D(), { log: (_l: string, msg: string) => { logs.push(msg); } } as never);
  const { man, clips, skeleton } = body === 'fox' ? { ...(await foxClips()), skeleton: await foxSkeleton() } : await dragon();
  const e = new V2Engine(man, clips, skeleton, { random: seededRandom(5) });
  host.attachEngine(e);
  host.setSize(0.75); // the streamer's size setting: room for a box and the face cam on one floor (a solid keeps a body length clear)
  host.layout(PICTURE);
  host.setMarkedSources(marked);
  return { host, e, skeleton, logs };
};
export const command = (r: MoveRequest) => ({ cmd: 'move', [r.field]: r.name, ...(r.stay ? { stay: true } : {}) });

/** The bones of the body, projected: how deep any of them is inside a rectangle of the picture (0: none is). */
const v = new THREE.Vector3();
export function inside(f: StageFrame, skeleton: THREE.Object3D, r: PictureRect): number {
  skeleton.updateMatrixWorld(true);
  let worst = 0;
  skeleton.traverse((o) => {
    if (!(o as THREE.Bone).isBone) return;
    o.getWorldPosition(v);
    const p = project(f, v), depth = Math.min(p.x - r.x0, r.x1 - p.x, p.y - r.y0, r.y1 - p.y);
    worst = Math.max(worst, depth);
  });
  return worst;
}
/** A sitting body's bones may hang this far (px) over a perch's top edge; it is never IN the picture below it. */
export const PERCH_EDGE_PX = 12;
/**
 * Runs the stage frame by frame until `done` (or the time is up), the worst overlap kept for each rect of `marked`
 * (a perch's from its top edge less PERCH_EDGE_PX), by its respelled name, with the height's range.
 */
export function watchAll(host: StageHost, skeleton: THREE.Object3D, done: () => boolean, seconds = 40, marked: StageMarkedSources = MARKED, each?: () => void) {
  const f = host.v2Frame!, things = readMarks(marked, f.sizePx, new Set());
  const worst: Record<string, number> = Object.fromEntries(things.map((t) => [t.name, 0]));
  const out = { worst, frames: 0, maxHeight: 0, minHeight: Infinity };
  for (let i = 0; i < seconds * FPS && !done(); i++) {
    host.update(1 / FPS);
    each?.();
    out.frames++;
    for (const t of things) worst[t.name] = Math.max(worst[t.name]!, inside(f, skeleton, t.mark === 'perch' ? { ...t.rect, y0: t.rect.y0 + PERCH_EDGE_PX } : t.rect));
    const h = host.engine!.height ?? 0;
    out.maxHeight = Math.max(out.maxHeight, h);
    out.minHeight = Math.min(out.minHeight, h);
  }
  return out;
}
/** The slice C proof's watch: the box and the face cam below its top. */
export function watch(host: StageHost, skeleton: THREE.Object3D, done: () => boolean, seconds = 40) {
  const w = watchAll(host, skeleton, done, seconds);
  return { box: w.worst.alert_box!, camBelowTop: w.worst.face_cam!, frames: w.frames, maxHeight: w.maxHeight };
}
/** One skill line, as a brain's reply ends: resolved by the book against the stage's registry, sent as the daemon sends it. */
export function say(host: StageHost, reply: string) {
  const line = takeSkill(reply).line!;
  const r = resolveSkill(SKILL_BOOK, { registry: host.moveRegistry() }, line);
  if (!r.ok) throw new Error(`the book refused '${reply}'`);
  const steps = r.act.kind === 'move' ? [r.act.request] : r.act.kind === 'steps' ? r.act.steps : [];
  return steps.map((s) => host.move(command(s)));
}
export const settled = (host: StageHost) => () => !host.engine!.going && host.moveState()?.hold !== null;
