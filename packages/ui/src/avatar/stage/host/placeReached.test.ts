// A place the streamer names is reached from anywhere on the floor, beside the face cam
// included, and the journey's fly up is not refused by a face cam it was never told to stand under. The stone world and
// the v2 dragon at the Dev Suite's canvas (1920x1080), driven by the requests the daemon sends for a book row, read
// over each move's window, never one sample.
//
// Measured on a07e53c7 and again on 5957dfc8 (the journey's part replayed: improvise, the resize case, then `go_side
// right`, `go_side left lively`, `center`, `fly`). At a steady 30 fps it reached the left 6 of 6 and flew 6 of 6. At a
// page's uneven frames (1/60 to 1/24 s, one in ten a 0.1 s hitch) the braked run to "the floor beside the facecam"
// stopped inside the face cam's span on 2 of 6 seeds (x 0.180, 0.196) and 3 of 6 (x 0.144, 0.172, 0.145): the free
// floor ends at x 0.125, where the span begins. Every miss of the two journeys was one of those runs. From there:
// - (a) `go_side left` answered "runs to the left" and nothing moved (the page's "stayed centre"). The deciding line is
//   `V2Commands.through`: the direct way is no walk (the face cam's floor span is between), so it routes from the take-off
//   spot its wings clear (`landNear`, x 0.125); that way is a walk, and it was returned with nothing started.
// - (b) `center` was "already there" (the zone is the centre) and `fly` was refused "the facecam is in the way up
//   there": it stood under the face cam's column. Not from a07e53c7's band (`inBand`): with that line reverted the same
//   three seeds were refused from the same x. The deciding line is where it was left: `Body.moveActor` carried a braked
//   (ordered) run past its goal on a long frame. On 8a306192 the case before it never ordered `go_side right`.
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
import type { MarkedFloor } from '../v2/v2Marks.ts';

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

/** The Dev Suite's canvas, where the face cam covers the right third (the journeys' size). */
const SIZE = [1920, 1080] as const;
/** Two seeds (the host's and the engine's): the body's draws differ, the rule does not. */
const SEEDS = [[3, 5], [2, 3]] as const;
/**
 * Where it stands, metres past the free floor's end into the face cam's span: the two measured stops (x 0.18 and
 * 0.196 against the end at 0.125) and one a hair inside.
 */
const INSIDE_M = [0.01, 0.055, 0.07] as const;
/** The journey's windows: `body-ordered-move-fast` reads the left by 12 s, `body-fly-up-row` the top by 15 s. */
const LEFT_S = 12;
const TOP_S = 15;
/** The journey's settle after a setup row, and its wait after `go_side right`. */
const SETTLE_S = 12;
const SIDE_S = 15;
/**
 * The uneven frames' seeds, and their hitch (share of frames, and its length). On 5957dfc8 (before the fix) these four
 * carried the stop 0.043, 0.063, 0.051 and 0.021 m past the free floor's end on seeds 3/5 (7 of 14 seeds swept did; none
 * on seeds 2/3, kept as the control).
 */
const FRAME_SEEDS = [1, 3, 9, 14] as const;
const HITCH_SHARE = 0.1;
const HITCH_S = 0.1;
/** The stand's blend after an ordered stop moves its root under a millimetre (0.0008 m measured); a hitch's carry was 0.021 to 0.063 m. */
const BLEND_M = 0.002;

async function stage(seeds: readonly [number, number]) {
  const host = new StageHost(obsPresenter(STONE), new THREE.Object3D(), { log: () => undefined, random: seededRandom(seeds[0]) } as never);
  host.setEnergy('lively', 'everywhere');
  const { man, clips } = await dragon();
  host.attachEngine(new V2Engine(man, clips, await skeleton(), { random: seededRandom(seeds[1]) }));
  host.layout({ widthPx: SIZE[0], heightPx: SIZE[1] });
  run(host, 1);
  return host;
}
const req = (r: MoveRequest) => ({ cmd: 'move', [r.field]: r.name, ...(r.stay ? { stay: true } : {}), ...(r.at ? { at: r.at } : {}) });
/** What the daemon sends for a skill line of the book, and the body's answers. */
const row = (host: StageHost, line: string) => {
  const [name = '', ...rest] = line.split(' ');
  const r = resolveSkill(SKILL_BOOK, { registry: host.moveRegistry(), seats: {}, locks: {} }, { row: name, arg: rest.join(' ') });
  if (!r.ok) throw new Error(`SKILL ${line}: ${r.why}`);
  const steps = r.act.kind === 'steps' ? r.act.steps : r.act.kind === 'move' ? [r.act.request] : [];
  return steps.map((s) => host.move(req(s) as never));
};
const engineOf = (host: StageHost) => (host as unknown as { engineV2: V2Engine }).engineV2;
const marksOf = (host: StageHost) => (host as unknown as { v2Commands: { host: { marks(): MarkedFloor } } }).v2Commands.host.marks();
type Frame = { t: number; line: string; zone: string; screen: string; x: number };
/** Each frame's time step: a steady 30 fps, or a page's uneven one (`uneven`). */
type Step = () => number;
const steady: Step = () => 1 / FPS;
/**
 * A browser page's frames, seeded: mostly 1/60 to 1/24 s, one in ten a 0.1 s hitch (the measured replay's pattern, which
 * left the run 0.055 to 0.07 m inside the face cam's span on 2 and 3 of 6 seeds).
 */
const uneven = (seed: number): Step => { const r = seededRandom(seed); return () => (r() < HITCH_SHARE ? HITCH_S : 1 / 60 + r() / 40); };
function run(host: StageHost, seconds: number, dt: Step = steady): Frame[] {
  const out: Frame[] = [], e = engineOf(host);
  for (let t = 0; t < seconds;) {
    const d = dt();
    host.update(d);
    t += d;
    const s = host.moveState()!;
    out.push({ t, line: s.line, zone: s.zone, screen: s.screen ?? '', x: e.state.x });
  }
  return out;
}
const at = (f: Frame | undefined) => (f ? `t+${f.t.toFixed(1)} ${f.line} (x ${f.x.toFixed(3)})` : null);

/** On the floor inside the face cam's span, `d` metres past the free floor's end (where the page's frames left it). */
function besideTheFacecam(host: StageHost, d: number): number {
  const m = marksOf(host), e = engineOf(host), cam = m.blocked.find((b) => b.name === 'facecam');
  expect(cam, 'the setup: the face cam blocks the floor at 1920x1080').toBeDefined();
  const end = m.freeNear(cam!.span[1]), x = end + d;
  expect(Math.abs(end - cam!.span[0]), 'the setup: the free floor ends where the face cam begins').toBeLessThan(1e-6);
  e.placeAt!(x, m.band[0], 0);
  host.update(1 / FPS);
  expect(m.between(e.state.x, end - 1), 'the setup: it stands inside the face cam\'s floor span').toBe('facecam');
  return x;
}

describe('B5 named place reached: from beside the face cam, a place is reached and the fly up leaves (stone world, the v2 dragon, 1920x1080)', () => {
  for (const seeds of SEEDS) for (const d of INSIDE_M) {
    const name = `${d} m inside the face cam's span, seeds ${seeds.join('/')}`;

    it.skipIf(!dragonPresent)(`(a) an accepted "go_side left" goes and reaches the left within ${LEFT_S} s (${name})`, { timeout: 120_000 }, async () => {
      const host = await stage(seeds), x0 = besideTheFacecam(host, d);
      const [a] = row(host, 'go_side left');
      expect(a!.outcome, a!.reason).toBe('accepted');
      const win = run(host, LEFT_S);
      expect(at(win.find((f) => /going to left/.test(f.line))), `"${a!.reason}" and nothing moved from x ${x0.toFixed(3)}`).not.toBeNull();
      expect(at(win.find((f) => /^left/.test(f.zone))), `never reached the left; ended ${at(win.at(-1))}`).not.toBeNull();
    });

  }

  for (const seeds of SEEDS) for (const frames of FRAME_SEEDS) {
    const name = `the page's uneven frames ${frames}, seeds ${seeds.join('/')}`;
    it.skipIf(!dragonPresent)(`(b) "go_side right" stops on the free floor, never inside the face cam's span; then "fly" gets into the top within ${TOP_S} s (${name})`, { timeout: 180_000 }, async () => {
      const host = await stage(seeds), m = marksOf(host), e = engineOf(host), dt = uneven(frames);
      const end = m.freeNear(m.blocked.find((b) => b.name === 'facecam')!.span[1]);
      row(host, 'center'); run(host, SETTLE_S, dt); // the journey's setup (lively, centre)
      expect(row(host, 'go_side right')[0]!.outcome).toBe('accepted');
      // The run's own stop: the frames while it goes and the one it stops on (the held life's idle drifts its root a few
      // millimetres in place afterwards, 0.006 m measured; that is no move and is not read here).
      const go = run(host, SIDE_S, dt), last = go.findLastIndex((f) => /going to right/.test(f.line));
      expect(last, 'never went right').toBeGreaterThanOrEqual(0);
      const peak = go.slice(0, last + 2).reduce((a, f) => (f.x > a.x ? f : a)), past = peak.x - end;
      expect(past, `the run carried ${past.toFixed(3)} m past the free floor's end (x ${end.toFixed(3)}) into the face cam's span, ${at(peak)}`).toBeLessThanOrEqual(BLEND_M);
      row(host, 'center'); run(host, SETTLE_S, dt); // body-fly-up-row's setup
      const [a] = row(host, 'fly');
      expect(a!.outcome, `${a!.reason}, from x ${e.state.x.toFixed(3)}`).toBe('accepted');
      const win = run(host, TOP_S, dt);
      expect(at(win.find((f) => /^in view, top/.test(f.screen))), `never flew up; ended ${at(win.at(-1))}`).not.toBeNull();
    });
  }
});
