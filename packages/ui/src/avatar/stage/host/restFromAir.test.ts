// A rest order given while it flies lands, lies and stays down, and nothing unordered
// takes it off again; only a new order does. The stone world and the v2 dragon at the journey's own setup
// (`words-lie-down`: range everywhere, energy lively, centre), driven by the request the daemon sends for `play lie`,
// and read over the journey's windows, never one sample.
//
// Measured on 8a306192 (1920x1080, eight seeds): at lively it takes to the air by itself; `play lie` sent mid-flight was
// REFUSED every time, "the facecam is in the way up there", after its rest had already lowered the energy to calm. With
// no order in force it finished its own flight, hovered, landed at t+8.5 s and lived on at calm: it never lay by t+20 s
// on most seeds, and took off again by itself ("stand to fly", t+13 s to t+50 s). The journey's red line.
// The deciding line: `MarkedFloor.route`'s column check. Coming down where it is, the landing point `landNear` picks is
// the face cam's wing-clear edge itself, and the body's depth had drifted 2e-6 m off the strip, so that edge, computed
// on the route's own depth band, fell 4e-7 m inside the face cam's column: refused.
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

/**
 * Its own flight (the journey's case): the Dev Suite's canvas, where at lively it takes an air route by itself (every
 * one of eight seeds on 8a306192; at 2560x1440 none did in 240 s). Seeds are the host's and the engine's.
 */
const SELF = { size: [1920, 1080], seeds: [[3, 5], [7, 11], [9, 4], [2, 3]] } as const;
/** A told hover (`take_off`) at the canvas and a streamer's canvas: green on 8a306192 (B6's `downThen`), kept so. */
const TOLD = { sizes: [[1920, 1080], [2560, 1440]], seeds: [3, 5] } as const;
/** The journey's settle before the order; then its first self-chosen flight is waited for, up to this bound. */
const SETTLE_S = 12;
const AIR_WAIT_S = 90;
/** Off the ground: the engine's height (metres), clear of the float slack and a hop on a clip's own lift. */
const OFF_GROUND_M = 0.25;
/** The journey's windows (`words-lie-down`): down within 20 s, still down from t+20 s to t+50 s. */
const LIE_S = 20;
const HOLD_TO_S = 50;
/** Pin 2's longer watch: past the improvise and wander ticks that took it off on the base (t+13 s to t+50 s). */
const NOTHING_UNORDERED_S = 90;
/** A new order wakes it (B2's wake window). */
const WAKE_S = 15;
const LAY = /^(lie|sit to lie|lie to sleep|sleep|doing lie)/;
const DOWN = /^(sleep|lie|sit to lie|stand to sit|doing sleep|idle doze|doing lie)/;
const AWAKE = /^(stand|walk|trot|run|sit to stand|wake|turn|yip|bark|jump|pounce|stretch|shake|idle (?!doze)|stand to fly|fly|hover)/;

const engineOf = (host: StageHost) => (host as unknown as { engineV2: V2Engine }).engineV2;
const req = (r: MoveRequest) => ({ cmd: 'move', [r.field]: r.name, ...(r.stay ? { stay: true } : {}), ...(r.at ? { at: r.at } : {}) });
/** What the daemon sends for a skill line of the book (the same resolution the daemon makes). */
const row = (host: StageHost, line: string) => {
  const [name = '', ...rest] = line.split(' ');
  const r = resolveSkill(SKILL_BOOK, { registry: host.moveRegistry(), seats: {}, locks: {} }, { row: name, arg: rest.join(' ') });
  if (!r.ok) throw new Error(`SKILL ${line}: ${r.why}`);
  const steps = r.act.kind === 'steps' ? r.act.steps : r.act.kind === 'move' ? [r.act.request] : [];
  return steps.map((s) => host.move(req(s) as never));
};
type Frame = { t: number; activity: string; y: number };
function run(host: StageHost, seconds: number, from = 0): Frame[] {
  const out: Frame[] = [], e = engineOf(host);
  for (let i = 0; i < Math.round(seconds * FPS); i++) {
    host.update(1 / FPS);
    out.push({ t: from + (i + 1) / FPS, activity: host.moveState()!.activity, y: e.height });
  }
  return out;
}
const at = (f: Frame | undefined) => (f ? `t+${f.t.toFixed(1)} ${f.activity} at ${f.y.toFixed(2)} m` : null);

/**
 * The journey's setup, then in the air: its own first air route ('self'), or a told take-off held in the hover ('told').
 * The order is sent while it is up there (the mark is 0).
 */
async function inTheAir(w: number, h: number, seeds: readonly [number, number], how: 'self' | 'told') {
  const host = new StageHost(obsPresenter(STONE), new THREE.Object3D(), { log: () => undefined, random: seededRandom(seeds[0]) } as never);
  host.setEnergy('calm', 'everywhere');
  const { man, clips } = await dragon();
  host.attachEngine(new V2Engine(man, clips, await skeleton(), { random: seededRandom(seeds[1]) }));
  host.layout({ widthPx: w, heightPx: h });
  run(host, 1);
  host.move({ cmd: 'move', energy: 'lively' } as never);
  row(host, 'center');
  run(host, SETTLE_S);
  const e = engineOf(host);
  if (how === 'told') expect(row(host, 'take_off')[0]!.outcome, 'the take-off (the setup)').toBe('accepted');
  const up = () => (how === 'told' ? e.hovering : e.height > OFF_GROUND_M);
  for (let i = 0; i < AIR_WAIT_S * FPS && !up(); i++) host.update(1 / FPS);
  expect(e.height, `never in the air (the setup, ${how})`).toBeGreaterThan(OFF_GROUND_M);
  return host;
}

describe('B2 rest from the air: a rest order while it flies lands, lies and stays down (stone world, the v2 dragon)', () => {
  const cases = [
    ...SELF.seeds.map((seeds) => ({ w: SELF.size[0], h: SELF.size[1], seeds, how: 'self' as const })),
    ...TOLD.sizes.map(([w, h]) => ({ w, h, seeds: TOLD.seeds, how: 'told' as const })),
  ];
  for (const { w, h, seeds, how } of cases) {
    const name = `${how === 'self' ? 'its own flight' : 'a told hover'}, ${w}x${h}, seeds ${seeds.join('/')}`;
    it.skipIf(!dragonPresent)(`"play lie" in flight: down within ${LIE_S} s and still down to t+${HOLD_TO_S} s (${name})`, { timeout: 120_000 }, async () => {
      const host = await inTheAir(w, h, seeds, how);
      const [a] = row(host, 'play lie');
      expect(a!.outcome, a!.reason).toBe('accepted');
      const lie = run(host, LIE_S), hold = run(host, HOLD_TO_S - LIE_S, LIE_S);
      expect(at(lie.find((f) => LAY.test(f.activity) && f.y < OFF_GROUND_M)), 'never lay down').not.toBeNull();
      expect(at(hold.find((f) => !DOWN.test(f.activity) || f.y >= OFF_GROUND_M)), 'got up by itself').toBeNull();
    });

    it.skipIf(!dragonPresent)(`after "play lie" in flight nothing unordered takes it off; a new order does (${name})`, { timeout: 120_000 }, async () => {
      const host = await inTheAir(w, h, seeds, how);
      row(host, 'play lie');
      const lie = run(host, LIE_S), watch = run(host, NOTHING_UNORDERED_S, LIE_S);
      expect(at(lie.find((f) => LAY.test(f.activity))), 'never lay down').not.toBeNull();
      expect(at(watch.find((f) => AWAKE.test(f.activity) || f.y >= OFF_GROUND_M)), 'taken off it unordered').toBeNull();
      for (const a of row(host, 'land')) expect(a.outcome, a.reason).not.toBe('refused');
      expect(at(run(host, WAKE_S).find((f) => AWAKE.test(f.activity))), 'the new order did not get it up').not.toBeNull();
    });
  }
});
