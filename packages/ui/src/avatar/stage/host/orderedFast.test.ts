// Card B5 "ordered moves are fast": a place the streamer names is reached by run or fly, never a walk; the life's own
// wander keeps its walk. The stone world and the v2 dragon, driven by the requests the daemon sends for a book row
// (the same resolution, against the body's own registry), read over each move's window, never one sample.
//
// Measured on f347f380 (the card's base), at 2560x1440 and 1280x720 over two seeds, with the body in view: every ordered
// place on the floor (center, go_side, go_edge, go_facecam beside, go_spot on the floor) answered "walks to …" or went
// there playing `walk`; only the ways through the air flew. B4 ran only from out of view. The literal words are used on
// purpose (no import of the fix), so the pin is red on the base by its assertions.
//
// The short hop and the wall (body.ts `Goal.brake`): a gait waits for its next footfall before it is left, so an unbraked
// run carried up to one cycle past its goal (measured: told a spot 0.03 m away it ran 0.45 m past it; told the left edge
// it ended 0.24 m past the wall, "at the left edge"). The ordered goal is braked: the run is left the moment it arrives,
// and it stops on its place at any distance. Pinned so the widening never turns a nudge into an overshoot.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import * as THREE from 'three';
import { SKILL_BOOK, resolveSkill } from '@nakama/contracts/skillBook';
import type { MoveRequest } from '@nakama/contracts/body';
import { obsPresenter } from '../presenters/obsPresenter.ts';
import { StageHost } from './stageHost.ts';
import { V2Engine } from '../../companion/v2/engine.ts';
import { seededRandom } from '../../companion/machine.ts';
import { readManifest } from '../../companion/package/manifestV2.ts';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { dragonPresent } from './marksV2.testkit.ts';
import { spotOf } from '../v2/v2Picture.ts';
import type { StageFrame } from '../space/frame.ts';
import { gaitTableFor } from '../../companion/v2/gait/table.ts';

const STONE = JSON.parse(readFileSync(new URL('../../../../../../library/worlds/obs_stage_stone/scene.json', import.meta.url), 'utf8'));
const FPS = 30;
const DRAGON_DIR = new URL('../../../../../../library/companions/winged-quadruped/dragon/', import.meta.url);
const glb = async (url: URL) => { const b = readFileSync(url); return new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, ''); };
let loaded: Promise<{ man: ReturnType<typeof readManifest>['value'] & object; clips: Map<string, THREE.AnimationClip> }> | null = null;
const dragon = () => (loaded ??= (async () => {
  const man = readManifest(JSON.parse(readFileSync(new URL('companion.json', DRAGON_DIR), 'utf8'))).value!;
  const clips = new Map<string, THREE.AnimationClip>();
  await Promise.all(man.clips.map(async (c) => { const clip = (await glb(new URL(c.file, DRAGON_DIR))).animations[0]!; clip.name = c.name; clips.set(c.name, clip); }));
  return { man, clips };
})());
const skeleton = async () => (await glb(new URL(`clips/${readdirSync(new URL('clips/', DRAGON_DIR)).sort()[0]!}`, DRAGON_DIR))).scene;

/** A streamer's canvas and the stone stage's 720p (the card's two measured sizes). */
const PICTURES = [[2560, 1440], [1280, 720]] as const;
/** Two seeds per size (the host's and the engine's): the body's draws differ, the rule does not. */
const SEEDS = [[3, 5], [7, 11]] as const;
/** Where each order is sent from: a told place, held (the dragon spawns at the centre, so `center` alone holds nothing). */
const FROM = ['go_side left', 'center'] as const;
/** Every ordered place on the floor the book offers (the air places fly by their nature, and are not walked). */
const ORDERS = ['center', 'go_side left', 'go_side right', 'go_edge left', 'go_edge right', 'go_facecam beside', 'go_spot 0.15 0', 'go_spot 0.85 0'] as const;
/** The window a told move is read over: the widest floor crossed at the walk takes under this. */
const MOVE_WINDOW_S = 12;
/** The stride lock's come-down to the walk before an ordered point (card C2b): the dragon's table, the authoring pipeline's metres (k = 1 on the stone stage). */
const RUN_MIN_M = gaitTableFor('dragon')!.ground.runMinDist;
/** The life alone, read this long at each size and seed. */
const LIFE_WINDOW_S = 120;
/** The hop pin's nudge: well inside one run cycle (1.1 m/s over 12 frames at 30 fps, 0.44 m on the v2 dragon). */
const HOP_M = 0.1;
/** A step ends within a stride of its spot (v2Commands ARRIVE_REACH_M). */
const STOP_REACH_M = 0.15;

async function stage(w: number, h: number, seeds: readonly [number, number], energy: 'calm' | 'lively' | 'hyper' = 'calm') {
  const host = new StageHost(obsPresenter(STONE), new THREE.Object3D(), { log: () => undefined, random: seededRandom(seeds[0]) } as never);
  host.setEnergy(energy, 'everywhere');
  const { man, clips } = await dragon();
  host.attachEngine(new V2Engine(man, clips, await skeleton(), { random: seededRandom(seeds[1]) }));
  host.layout({ widthPx: w, heightPx: h });
  run(host, 1);
  return host;
}
const req = (r: MoveRequest) => ({ cmd: 'move', [r.field]: r.name, ...(r.stay ? { stay: true } : {}), ...(r.at ? { at: r.at } : {}) });
/** What the daemon sends for a skill line of the book, and the body's answers; a row it cannot resolve sends nothing. */
const row = (host: StageHost, line: string) => {
  const [name = '', ...rest] = line.split(' ');
  const r = resolveSkill(SKILL_BOOK, { registry: host.moveRegistry(), seats: {}, locks: {} }, { row: name, arg: rest.join(' ') });
  if (!r.ok) return { sent: false as const, why: r.why, answers: [] };
  const steps = r.act.kind === 'steps' ? r.act.steps : r.act.kind === 'move' ? [r.act.request] : [];
  return { sent: true as const, why: '', answers: steps.map((s) => host.move(req(s) as never)) };
};
const engineOf = (host: StageHost) => (host as unknown as { engineV2: V2Engine }).engineV2;
/** The clip the body stands in each frame (its gait while it goes), and whether it is on a told move. */
type Frame = { t: number; clip: string; going: boolean; x: number };
function run(host: StageHost, seconds: number): Frame[] {
  const out: Frame[] = [], e = engineOf(host);
  for (let i = 0; i < Math.round(seconds * FPS); i++) {
    host.update(1 / FPS);
    const s = host.moveState()!;
    out.push({ t: (i + 1) / FPS, clip: e.state.place, going: /^going to /.test(s.activity), x: e.state.x });
  }
  return out;
}

describe('B5: an ordered place is reached by run or fly, never a walk (stone world, the v2 dragon, in view)', () => {
  for (const [w, h] of PICTURES) for (const seeds of SEEDS) {
    it.skipIf(!dragonPresent)(`every ordered floor place answers and goes by run or fly (${w}x${h}, seeds ${seeds.join('/')})`, { timeout: 600_000 }, async () => {
      const walked: string[] = [], went: string[] = [], left: string[] = [];
      for (const from of FROM) for (const order of ORDERS) {
        const host = await stage(w, h, seeds);
        row(host, from); run(host, MOVE_WINDOW_S);
        expect(host.moveState()!.screen, `${from}: the setup is in view`).toMatch(/^(in view|at the)/);
        const r = row(host, order);
        expect(r.sent, `${order}: sent nothing: ${r.why}`).toBe(true);
        const said = r.answers.map((a) => `${a.outcome} (${a.reason})`).join('; ');
        if (/\b(walks|trots|steps)\b/.test(said)) walked.push(`${from} -> ${order}: ${said}`);
        if (!r.answers.every((a) => a.outcome === 'accepted') || /already/.test(said)) continue; // refused or there: no move to read
        const all = run(host, MOVE_WINDOW_S), win = all.filter((s) => s.going);
        const gaits = [...new Set(win.map((s) => s.clip))];
        // Re-pinned, card C2b (ruling a, the stride lock carries the ground): was no walk frame at all (the clip card's
        // run from its first frame); now the lock's run starts on its walk (`walkBeforeRun`) and comes down to it
        // `runMinDist` short of its point so it stops short, never past. A walk is only that: before the first run frame
        // and after the last, never between, never without a run, and the come-down no longer than `runMinDist`.
        const r0 = win.findIndex((s) => s.clip === 'run'), r1 = win.findLastIndex((s) => s.clip === 'run');
        const down = r1 < 0 ? 0 : Math.max(0, ...win.slice(r1).filter((s) => s.clip === 'walk').map((s) => Math.abs(s.x - win[r1]!.x)));
        if (gaits.includes('walk') && (r0 < 0 || win.slice(r0, r1 + 1).some((s) => s.clip === 'walk') || down > RUN_MIN_M)) walked.push(`${from} -> ${order}: played walk (${gaits.join(', ')}; come-down ${down.toFixed(2)} m), answered ${said}`);
        if (gaits.some((g) => g === 'run' || /^fly|hover/.test(g))) went.push(order);
        if (!/^in view/.test(host.moveState()!.screen ?? '')) left.push(`${from} -> ${order}: ended ${host.moveState()!.screen}`); // a run never carries it past a wall
      }
      expect(walked, 'walked on an order').toEqual([]);
      expect(left, 'an ordered run ended out of the picture').toEqual([]);
      expect(went.length, 'too few orders moved to read').toBeGreaterThanOrEqual(6);
    });
  }

  for (const [w, h] of PICTURES) for (const seeds of SEEDS) {
    it.skipIf(!dragonPresent)(`a short hop runs too, and stops on its spot, never past it (${w}x${h}, seeds ${seeds.join('/')})`, { timeout: 180_000 }, async () => {
      const host = await stage(w, h, seeds), e = engineOf(host);
      // A clean start on free floor, a stride in from the left wall (free at both sizes): at 1280 seeds 3/5 the body lives
      // past the floor's end inside the face cam's box (x 0.92 against 0.72), and every order from there flies (on the card).
      const cmds = (host as unknown as { v2Commands: { host: { frame(): StageFrame }; floorAt(): { x: [number, number]; z: number } } }).v2Commands;
      const f = cmds.host.frame(), fl = cmds.floorAt();
      e.placeAt!(fl.x[0] + 2 * STOP_REACH_M, fl.z, 0); run(host, 1);
      expect(host.moveState()!.screen, 'the setup: in view, on the floor').toMatch(/^in view/);
      const x0 = e.state.x, across = spotOf(f, { x: x0 + HOP_M, y: 0, z: e.state.z }).across; // where it stands, nudged right by HOP_M
      const r = row(host, `go_spot ${across.toFixed(4)} 0`);
      expect(r.answers.map((a) => a.outcome)).toEqual(['accepted']);
      const goal = (e as unknown as { body: { goal: { x: number } | null } }).body.goal;
      expect(goal, `set no goal: ${r.answers[0]!.reason}, from ${x0.toFixed(3)} (${host.moveState()!.screen}), going ${e.going}, flying ${e.flying}`).not.toBeNull();
      const gx = goal!.x, dir = Math.sign(gx - x0) || 1;
      const win = run(host, MOVE_WINDOW_S);
      expect(Math.abs(gx - x0), `the hop's way (from ${x0.toFixed(3)} to ${gx.toFixed(3)}, ${r.answers[0]!.reason})`).toBeLessThan(3 * HOP_M);
      const ran = win.findIndex((s) => s.clip === 'run'); // before it, the life's own walk blending out (the setup leaves it walking)
      expect(ran, 'never ran').toBeGreaterThanOrEqual(0);
      expect(win.slice(ran).some((s) => s.clip === 'walk' && s.going), 'walked a told hop').toBe(false);
      const past = Math.max(0, ...win.map((s) => dir * (s.x - gx)));
      expect(past, 'went past its spot').toBeLessThanOrEqual(STOP_REACH_M);
      expect(Math.abs(e.state.x - gx)).toBeLessThanOrEqual(STOP_REACH_M);
    });
  }

  // Already holding on f347f380 (measured): the life's own wander walks and never runs while calm; pinned so B5's widening
  // never reaches the idle and turns it into a sprint.
  for (const [w, h] of PICTURES) {
    it.skipIf(!dragonPresent)(`the life alone keeps its walk: calm, it never runs (${w}x${h}, ${LIFE_WINDOW_S} s, two seeds)`, { timeout: 240_000 }, async () => {
      let walked = 0;
      for (const seeds of SEEDS) {
        const host = await stage(w, h, seeds);
        const win = run(host, LIFE_WINDOW_S);
        expect(win.filter((s) => s.clip === 'run').length, `seeds ${seeds.join('/')}: ran unordered`).toBe(0);
        expect(win.some((s) => s.going), `seeds ${seeds.join('/')}: the life was told a place`).toBe(false);
        walked += win.filter((s) => s.clip === 'walk').length;
      }
      expect(walked, 'the life never walked: nothing here proves its walk is kept').toBeGreaterThan(0);
    });
  }
});
