// Card B4 "in view": no move ends out of the picture, nothing unordered leaves it, and `center` from out of view comes
// back promptly by run or fly, never a walk. The stone world and the v2 dragon, driven by the requests the daemon
// sends for a book row (the same resolution, against the body's own registry), read the way the Dev Suite's journeys read
// the body: the state line's `screen` and `zone` over a time window, never one sample, at the three picture sizes.
//
// Measured on 4916066d (the card's base): at 1280x720 a told `roll` beside the face cam went wholly out of view past the
// left edge ("fly forward", then "fly to stand", zone out_of_view): the floor strip there is 0.42 m and the roll's whole
// move (its take-off and landing too) travels about 2.6 m; only the roll's own 40 frames were checked. `center` from out
// of view answered "walks". The life alone never left the picture (pinned here as holding). The literal words are used on
// purpose (no import of the fix), so the pin is red on the base by its assertions.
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

/** The picture sizes the card measures: a streamer's canvas, the stone stage's 720p, the harness page. */
const PICTURES = [[2560, 1440], [1280, 720], [960, 540]] as const;
/** Two seeds per size (the host's and the engine's): the body's draws differ, the rule does not. */
const SEEDS = [[3, 5], [7, 11]] as const;
/**
 * "Promptly", per picture size (criterion 2): the Dev Suite journey `body-center-from-out-of-view`'s own bounds, in view
 * within 8 s of the row and at the centre within 20 s, the same at every size (a run crosses the widest picture's out-of-
 * view margin in well under that; the measured times are on the card).
 */
const PROMPT_S: Record<string, { inView: number; atCentre: number }> = { '2560x1440': { inView: 8, atCentre: 20 }, '1280x720': { inView: 8, atCentre: 20 }, '960x540': { inView: 8, atCentre: 20 } };
/** How long after a trick the card reads the body: the journey `words-do-a-trick` reads 25 s; this reads past its landing. */
const TRICK_WINDOW_S = 40;
/** The life alone, read this long at each size, energy and seed. */
const LIFE_WINDOW_S = 120;
const OUT = /^out of view/;

async function stage(w: number, h: number, seeds: readonly [number, number], energy: 'calm' | 'lively' | 'hyper' = 'calm') {
  const host = new StageHost(obsPresenter(STONE), new THREE.Object3D(), { log: () => undefined, random: seededRandom(seeds[0]) } as never);
  host.setEnergy(energy, 'everywhere');
  const { man, clips } = await dragon();
  host.attachEngine(new V2Engine(man, clips, await skeleton(), { random: seededRandom(seeds[1]) }));
  host.layout({ widthPx: w, heightPx: h });
  run(host, 1);
  return host;
}
const req = (r: MoveRequest) => ({ cmd: 'move', [r.field]: r.name, ...(r.stay ? { stay: true } : {}) });
/** What the daemon sends for a skill line of the book, and the body's answers; a row it cannot resolve sends nothing. */
const row = (host: StageHost, line: string) => {
  const [name = '', ...rest] = line.split(' ');
  const r = resolveSkill(SKILL_BOOK, { registry: host.moveRegistry(), seats: {}, locks: {} }, { row: name, arg: rest.join(' ') });
  if (!r.ok) return { sent: false as const, why: r.why, answers: [] };
  const steps = r.act.kind === 'steps' ? r.act.steps : r.act.kind === 'move' ? [r.act.request] : [];
  return { sent: true as const, why: '', answers: steps.map((s) => host.move(req(s) as never)) };
};
type State = { t: number; zone: string; activity: string; screen: string };
function run(host: StageHost, seconds: number): State[] {
  const out: State[] = [];
  for (let i = 0; i < Math.round(seconds * FPS); i++) {
    host.update(1 / FPS);
    const s = host.moveState()!;
    out.push({ t: (i + 1) / FPS, zone: s.zone, activity: s.activity, screen: s.screen ?? '' });
  }
  return out;
}
const outOfView = (w: State[]) => w.filter((s) => OUT.test(s.screen) || s.zone === 'out_of_view').slice(0, 1).map((s) => `t+${s.t.toFixed(2)} ${s.activity}, ${s.zone}, ${s.screen}`);
const engineOf = (host: StageHost) => (host as unknown as { engineV2: V2Engine }).engineV2;

describe('B4: in view: no move ends out of the picture, and center brings it back promptly (stone world, the v2 dragon)', () => {
  // The journey words-do-a-trick's start (calm, the centre; the dragon spawns there, so it is told left first).
  for (const [w, h] of PICTURES.slice(0, 2)) for (const seeds of SEEDS) {
    it.skipIf(!dragonPresent)(`a told roll keeps its roll, and its whole move stays in view and comes down to rest (${w}x${h}, seeds ${seeds.join('/')})`, { timeout: 180_000 }, async () => {
      const host = await stage(w, h, seeds);
      row(host, 'go_side left'); run(host, 10);
      row(host, 'center'); run(host, 12);
      const r = row(host, 'roll');
      expect(r.sent, `sent nothing: ${r.why}`).toBe(true);
      expect(r.answers.map((a) => a.outcome)).toEqual(['accepted']);
      const win = run(host, TRICK_WINDOW_S);
      expect(win.some((s) => /fly roll|fly_roll/.test(s.activity)), 'did no roll').toBe(true);
      expect(outOfView(win).join(), 'left the picture').toBe('');
      const rolled = win.findLastIndex((s) => /fly roll|fly_roll/.test(s.activity));
      expect(win.slice(rolled).some((s) => /^stand$|^idle /.test(s.activity)), 'never came down after its roll').toBe(true);
      expect(win.at(-1)!.screen).toMatch(/^in view/);
    });
  }

  it.skipIf(!dragonPresent)('at 960x540 the face cam leaves no floor: the roll is refused by its name, and nothing leaves the picture', { timeout: 180_000 }, async () => {
    const host = await stage(960, 540, SEEDS[0]);
    const r = row(host, 'roll');
    expect(r.answers.map((a) => `${a.outcome} (${a.reason})`)).toEqual(['refused (the facecam covers the whole floor)']);
    expect(outOfView(run(host, 20)).join(), 'left the picture').toBe('');
  });

  // Already holding on 4916066d (measured): pinned so a change to the life cannot walk or fly it out unordered.
  for (const [w, h] of PICTURES) for (const energy of ['calm', 'lively', 'hyper'] as const) {
    it.skipIf(!dragonPresent)(`the life alone never leaves the picture (${w}x${h}, ${energy}, ${LIFE_WINDOW_S} s, two seeds)`, { timeout: 240_000 }, async () => {
      for (const seeds of SEEDS) {
        const host = await stage(w, h, seeds, energy);
        expect(outOfView(run(host, LIFE_WINDOW_S)).join(), `seeds ${seeds.join('/')}: left the picture`).toBe('');
      }
    });
  }

  // Out of view as the base's roll left it (past the left edge, on the floor): then `center`.
  for (const [w, h] of PICTURES.slice(0, 2)) for (const seeds of SEEDS) {
    it.skipIf(!dragonPresent)(`center from out of view runs or flies back, never walks, in view within ${PROMPT_S[`${w}x${h}`]!.inView} s and at the centre within ${PROMPT_S[`${w}x${h}`]!.atCentre} s (${w}x${h}, seeds ${seeds.join('/')})`, { timeout: 180_000 }, async () => {
      const host = await stage(w, h, seeds, 'lively');
      row(host, 'go_side left'); run(host, 10);
      const e = engineOf(host), walk = (host as unknown as { frame(): { walk: { x: [number, number] } } | null }).frame?.()?.walk ?? null;
      const x0 = walk?.x[0] ?? e.state.x;
      for (let k = 1; k <= 8 && !OUT.test(host.moveState()!.screen ?? ''); k++) { e.placeAt(x0 - 0.5 * k, e.state.z, 0); run(host, 1 / FPS); }
      expect(host.moveState()!.screen, 'the setup: out of view').toMatch(OUT);
      const r = row(host, 'center');
      expect(r.sent, `sent nothing: ${r.why}`).toBe(true);
      const said = r.answers.map((a) => `${a.outcome} (${a.reason})`);
      expect(said.filter((a) => /^accepted \((walks|trots)/.test(a)), 'walked back').toEqual([]);
      expect(said.every((a) => /^accepted \((runs|flies)/.test(a)), said.join('; ')).toBe(true);
      const p = PROMPT_S[`${w}x${h}`]!, win = run(host, p.atCentre);
      const back = win.find((s) => /^in view/.test(s.screen));
      expect(back?.t ?? Infinity, 'was still out of view').toBeLessThanOrEqual(p.inView);
      expect(win.some((s) => s.zone === 'centre' || /beside the face/.test(s.activity) || (s.zone === 'left' && /^in view/.test(s.screen) && said.some((a) => /facecam/.test(a)))), 'never arrived').toBe(true);
    });
  }
});
