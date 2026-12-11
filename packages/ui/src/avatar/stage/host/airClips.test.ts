// Card B6 "improvise and flight steps": a told take-off leaves the ground, a told flight rises, and a run of steps
// (`improvise`) plays in order, each sent when the body says the one before is done, and ends in view. The stone world
// and the v2 dragon, driven by the requests the daemon sends for a book row (the same resolution, against the body's
// own registry), read over each move's window, never one sample.
//
// Measured on 75d52e28 (the card's base) at 2560x1440, 1920x1080 (the Dev Suite's canvas) and 1280x720, two seeds each:
// - `fly` (its forward flight, a gait) was answered "fly forwards along the floor", hopped on the clip's own lift and
//   stood again within 6 s, the engine's height 0 and the screen "bottom" throughout (the row's red line: "never reached
//   in view, top"). Red here by the answer and the reach.
// - `take_off` (its hover) played the hover loop where it stood: height 0, never in the air, then "hover to stand" when
//   its hold ended. Red here by the height.
// - `improvise go_side left, roll` ALREADY HOLDS on the base: left, then fly_roll_left once the body holds at left, in
//   view for the whole 40 s and at the end (the canvas run on ccf68673 that left the picture predates B4's `fit` and
//   `startInside`). Pinned here so it stays so.
// At 1280x720 the stone picture has no top (the `go_up` row itself is refused there): a flight rises to the shallow air
// box's top, or is refused by the planner with its reason (seeds 3/5: the face cam's box is over the climb). Never on the
// floor.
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

/** A streamer's canvas, the Dev Suite's canvas (the row journeys run there) and the stone stage's 720p. */
const TALL = [[2560, 1440], [1920, 1080]] as const;
const SMALL = [[1280, 720]] as const;
/** Two seeds per size (the host's and the engine's): the body's draws differ, the rule does not. */
const SEEDS = [[3, 5], [7, 11]] as const;
/** The journeys' own setup and windows (Dev Suite `body-fly-up-row`, `body-improvise-side-roll`): ms there, s here. */
const SETTLE_S = 12;
const REACH_TOP_S = 15;
const NO_LAND_FROM_S = 5;
const NO_LAND_TO_S = 30;
const STEPS_WINDOW_S = 40;
/** The journey's "landed" words: the ground's activities (body-fly-up-row's `never.activity`). */
const LANDED = /^(fly to stand|hover to stand|stand|walk|trot|run|sit|lie|sleep|idle|turn|yip|bark|pounce|jump|dig|sniff|stalk|wake|spin|play|proud|shake|stretch|head tilt|about)/;
/** Off the ground: the engine's own height (metres), well clear of the float slack and of a hop on a clip's own lift. */
const OFF_GROUND_M = 0.25;

/**
 * The daemon's run of steps, in small (packages/daemon/src/avatar/body.ts `run`, `answered`, `ingest`): the first step
 * is sent now; each next one when a state says the body holds after the step was taken, or at once when the step was
 * met "already"; a refusal drops the rest. The answers arrive after the step list is kept, as over the socket.
 */
class Steps {
  private left: MoveRequest[] = [];
  private phase: 'asked' | 'started' = 'asked';
  readonly sent: Array<{ t: number; name: string; outcome: string; reason: string }> = [];
  t = 0;
  host: StageHost | null = null;
  run(rs: readonly MoveRequest[]): void { const [first, ...rest] = rs; this.left = rest; this.send(first!); }
  private send(r: MoveRequest): void {
    this.phase = 'asked';
    const a = this.host!.move({ cmd: 'move', [r.field]: r.name, ...(r.stay ? { stay: true } : {}), ...(r.at ? { at: r.at } : {}) } as never);
    this.sent.push({ t: this.t, name: r.name, outcome: a.outcome, reason: a.reason });
    if (!this.left.length) return;
    if (/^already\b/.test(a.reason) || r.field === 'energy') this.next();
    else if (a.outcome !== 'refused') this.phase = 'started';
    else this.left = [];
  }
  private next(): void { const n = this.left.shift(); if (n) this.send(n); }
  /** A body state the stage logged (moveLane `report`): its hold says the step under way is done. */
  state(ctx: { hold?: unknown }): void { if ('hold' in ctx && ctx.hold != null && this.left.length && this.phase !== 'asked') this.next(); }
}

async function stage(w: number, h: number, seeds: readonly [number, number]) {
  const steps = new Steps();
  const log = (_l: string, _m: string, ctx?: Record<string, unknown>) => { if (ctx && 'hold' in ctx && 'zone' in ctx) steps.state(ctx); };
  const host = new StageHost(obsPresenter(STONE), new THREE.Object3D(), { log, random: seededRandom(seeds[0]) } as never);
  host.setEnergy('lively', 'everywhere'); // the journeys' `range everywhere`, `energy lively`
  const { man, clips } = await dragon();
  host.attachEngine(new V2Engine(man, clips, await skeleton(), { random: seededRandom(seeds[1]) }));
  host.layout({ widthPx: w, heightPx: h });
  steps.host = host;
  return { host, steps };
}
const engineOf = (host: StageHost) => (host as unknown as { engineV2: V2Engine }).engineV2;
/** What the daemon sends for a skill line of the book. */
const resolve = (host: StageHost, line: string): MoveRequest[] => {
  const [name = '', ...rest] = line.split(' ');
  const r = resolveSkill(SKILL_BOOK, { registry: host.moveRegistry(), seats: {}, locks: {} }, { row: name, arg: rest.join(' ') });
  if (!r.ok) throw new Error(`${line}: ${r.why}`);
  return r.act.kind === 'steps' ? [...r.act.steps] : r.act.kind === 'move' ? [r.act.request] : [];
};
type Frame = { t: number; y: number; zone: string; activity: string; screen: string };
function go(host: StageHost, steps: Steps, seconds: number): Frame[] {
  const out: Frame[] = [], e = engineOf(host);
  for (let i = 0; i < Math.round(seconds * FPS); i++) {
    steps.t += 1 / FPS; host.update(1 / FPS);
    const s = host.moveState()!;
    out.push({ t: steps.t, y: e.height, zone: s.zone, activity: s.activity, screen: s.screen ?? '' });
  }
  return out;
}
/** The journeys' setup: the centre, then the settle; the told line is sent at t = 0. */
async function told(w: number, h: number, seeds: readonly [number, number], line: string, seconds: number) {
  const { host, steps } = await stage(w, h, seeds);
  steps.run(resolve(host, 'center')); go(host, steps, SETTLE_S);
  steps.t = 0; steps.sent.length = 0;
  steps.run(resolve(host, line));
  return { frames: go(host, steps, seconds), sent: steps.sent, e: engineOf(host) };
}
const said = (sent: Steps['sent']) => sent.map((s) => `${s.name}: ${s.outcome} (${s.reason})`).join('; ');

describe('B6: a told flight rises and a told take-off leaves the ground (stone world, the v2 dragon)', () => {
  for (const [w, h] of TALL) for (const seeds of SEEDS) {
    it.skipIf(!dragonPresent)(`fly rises into the top and does not land (${w}x${h}, seeds ${seeds.join('/')})`, { timeout: 120_000 }, async () => {
      const { frames, sent } = await told(w, h, seeds, 'fly', NO_LAND_TO_S);
      expect(said(sent), 'answered as a floor gait').not.toMatch(/along the floor/);
      expect(sent.every((s) => s.outcome === 'accepted'), said(sent)).toBe(true);
      const top = frames.find((f) => f.t <= REACH_TOP_S && /^in view, top/.test(f.screen));
      expect(top, `never reached the top in ${REACH_TOP_S} s: last ${frames.at(-1)!.screen}`).toBeTruthy();
      const landed = frames.filter((f) => f.t >= NO_LAND_FROM_S && (LANDED.test(f.activity) || f.y < OFF_GROUND_M));
      expect(landed.slice(0, 1).map((f) => `t+${f.t.toFixed(1)} ${f.activity} at ${f.y.toFixed(2)} m`), 'landed').toEqual([]);
    });

    it.skipIf(!dragonPresent)(`take_off inside an improvise leaves the ground and holds the air (${w}x${h}, seeds ${seeds.join('/')})`, { timeout: 120_000 }, async () => {
      const { frames, sent, e } = await told(w, h, seeds, 'improvise go_side left, take_off', STEPS_WINDOW_S);
      expect(sent.map((s) => s.name), said(sent)).toEqual(['left', 'hover']);
      const off = sent[1]!;
      expect(off.outcome, said(sent)).toBe('accepted');
      const up = frames.find((f) => f.t > off.t && f.y >= OFF_GROUND_M);
      expect(up, `never left the ground: highest ${Math.max(...frames.map((f) => f.y)).toFixed(2)} m`).toBeTruthy();
      expect(frames.filter((f) => f.t > up!.t && f.y < OFF_GROUND_M).length, 'came down again in the window').toBe(0);
      expect(e.hovering, 'holds in the hover at the end').toBe(true);
    });

    // From the hover a told move comes down where it is and plays (v2Commands `downThen`, as in a flight): refused there
    // ("it holds in the air"), the daemon would drop the rest of the run. Green on the base only because its take-off never
    // left the ground; pinned against that refusal.
    it.skipIf(!dragonPresent)(`improvise take_off, roll: the roll follows the hover and plays (${w}x${h}, seeds ${seeds.join('/')})`, { timeout: 120_000 }, async () => {
      const { frames, sent } = await told(w, h, seeds, 'improvise take_off, roll', STEPS_WINDOW_S);
      expect(sent.map((s) => `${s.name}: ${s.outcome}`), said(sent)).toEqual(['hover: accepted', 'fly_roll_left: accepted']);
      expect(frames.some((f) => f.t >= sent[1]!.t && /roll/.test(f.activity)), 'the roll never played').toBe(true);
      expect(frames.filter((f) => !/^in view/.test(f.screen)).length, 'left the picture').toBe(0);
    });
  }

  for (const [w, h] of SMALL) for (const seeds of SEEDS) {
    it.skipIf(!dragonPresent)(`fly and take_off never play on the floor on a picture with no top (${w}x${h}, seeds ${seeds.join('/')})`, { timeout: 120_000 }, async () => {
      for (const line of ['fly', 'take_off']) {
        const { frames, sent } = await told(w, h, seeds, line, NO_LAND_TO_S);
        const a = sent[0]!;
        expect(a.reason, `${line}: answered as a floor gait`).not.toMatch(/along the floor|^plays /);
        if (a.outcome !== 'accepted') { expect(a.reason, `${line}: refused with no reason`).toMatch(/\w/); continue; }
        expect(frames.some((f) => f.y >= OFF_GROUND_M), `${line}: never left the ground`).toBe(true);
        expect(frames.filter((f) => f.t >= NO_LAND_FROM_S && f.y < OFF_GROUND_M).length, `${line}: came down`).toBe(0);
      }
    });
  }
});

describe('B6: improvise go_side left, roll runs its steps in order and ends in view (holds on 75d52e28)', () => {
  for (const [w, h] of [...TALL, ...SMALL]) for (const seeds of SEEDS) {
    it.skipIf(!dragonPresent)(`left, then the roll once it holds there; in view throughout (${w}x${h}, seeds ${seeds.join('/')})`, { timeout: 120_000 }, async () => {
      const { frames, sent } = await told(w, h, seeds, 'improvise go_side left, roll', STEPS_WINDOW_S);
      expect(sent.map((s) => s.name), said(sent)).toEqual(['left', 'fly_roll_left']);
      expect(sent.every((s) => s.outcome === 'accepted' || /^already\b/.test(s.reason)), said(sent)).toBe(true);
      const roll = sent[1]!;
      const atLeft = frames.find((f) => f.t <= roll.t + 1 / FPS && /^left/.test(f.zone));
      expect(atLeft ?? (roll.t === 0 ? true : undefined), 'the roll came before it was at the left').toBeTruthy();
      expect(frames.some((f) => f.t >= roll.t && /roll/.test(f.activity)), 'the roll never played').toBe(true);
      expect(frames.filter((f) => !/^in view/.test(f.screen)).slice(0, 1).map((f) => `t+${f.t.toFixed(1)} ${f.screen}`), 'left the picture').toEqual([]);
    });
  }
});
