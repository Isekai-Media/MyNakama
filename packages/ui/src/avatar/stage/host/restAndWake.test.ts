// Card B2 "rest and wake obey": a sleep order holds and lowers the energy, and every wake order wakes it. The stone
// world and the v2 dragon, driven by the requests the daemon sends (`{cmd:'move', action | energy}`) and read the way
// the Dev Suite's journeys read the body: the state line's activity and energy over a time window, never one sample.
// The windows are the journeys' own (body-sleep-holds-lively, body-wake-play-stand, words-lie-down).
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

/** The journeys' own patterns (Dev Suite cases.json). */
const ASLEEP = /^(sleep|lie to sleep|doing sleep|idle doze)/;
const AWAKE = /^(stand|walk|trot|run|sit to stand|wake|turn|yip|bark|jump|pounce|stretch|shake|idle (?!doze)|stand to fly|fly|hover)/;
const DOWN = /^(sleep|lie|sit to lie|stand to sit|doing sleep|idle doze|doing lie)/;

async function stage() {
  const host = new StageHost(obsPresenter(STONE), new THREE.Object3D(), { log: () => undefined } as never);
  host.setEnergy('calm', 'everywhere');
  const { man, clips } = await dragon();
  host.attachEngine(new V2Engine(man, clips, await skeleton(), { random: seededRandom(5) }));
  host.layout({ widthPx: 1920, heightPx: 1080 });
  run(host, 1);
  return host;
}
const req = (r: MoveRequest) => ({ cmd: 'move', [r.field]: r.name, ...(r.stay ? { stay: true } : {}) });
/** What the daemon sends for a skill line of the book (the same resolution the daemon makes). */
const row = (host: StageHost, line: string) => {
  const [name = '', ...rest] = line.split(' ');
  const r = resolveSkill(SKILL_BOOK, { registry: host.moveRegistry(), seats: {}, locks: {} }, { row: name, arg: rest.join(' ') });
  if (!r.ok) throw new Error(`SKILL ${line}: ${r.why}`);
  const steps = r.act.kind === 'steps' ? r.act.steps : r.act.kind === 'move' ? [r.act.request] : [];
  return steps.map((s) => host.move(req(s)));
};
/** One state a frame: the lane's activity and the energy in force, from `from` seconds (the mark is 0). */
function run(host: StageHost, seconds: number, from = 0): Array<{ t: number; activity: string; energy: string }> {
  const out: Array<{ t: number; activity: string; energy: string }> = [];
  for (let i = 0; i < Math.round(seconds * FPS); i++) {
    host.update(1 / FPS);
    const s = host.moveState()!;
    out.push({ t: from + (i + 1) / FPS, activity: s.activity, energy: s.energy });
  }
  return out;
}
const first = (states: ReturnType<typeof run>, re: RegExp, key: 'activity' | 'energy' = 'activity') => states.find((s) => re.test(s[key]))?.t ?? null;
const broke = (states: ReturnType<typeof run>, re: RegExp) => states.find((s) => !re.test(s.activity)) ?? null;

describe('B2: a rest order holds and lowers the energy, and a wake order wakes it (stone world, the v2 dragon)', () => {
  it.skipIf(!dragonPresent)('"play sleep" at lively: asleep within 15 s, the energy lowered within 20 s, and asleep from t+15 s to t+55 s', { timeout: 180_000 }, async () => {
    const host = await stage();
    host.move({ cmd: 'move', energy: 'lively' });
    run(host, 12);
    const [a] = row(host, 'play sleep');
    expect(a!.outcome).toBe('accepted');
    const fall = run(host, 15), hold = run(host, 40, 15);
    expect(first(fall, ASLEEP), 'never fell asleep').not.toBeNull();
    expect(broke(hold, ASLEEP), 'woke by itself').toBeNull();
    expect(first([...fall, ...hold].filter((s) => s.t <= 20), /^(idle|calm)$/, 'energy'), 'kept its energy').not.toBeNull();
  });

  it.skipIf(!dragonPresent)('"play lie" at lively: down within 20 s, the energy lowered, and still down from t+20 s to t+50 s', { timeout: 180_000 }, async () => {
    const host = await stage();
    host.move({ cmd: 'move', energy: 'lively' });
    run(host, 12);
    expect(row(host, 'play lie')[0]!.outcome).toBe('accepted');
    const lie = run(host, 20), hold = run(host, 30, 20);
    expect(first(lie, /^(lie|sit to lie|lie to sleep|sleep|doing lie)/), 'never lay down').not.toBeNull();
    expect(lie.at(-1)!.energy, 'kept its energy').toMatch(/^(idle|calm)$/);
    expect(broke(hold, DOWN), 'got up by itself').toBeNull();
  });

  it.skipIf(!dragonPresent)('a rest never raises the energy: "play sleep" at idle stays idle', { timeout: 180_000 }, async () => {
    const host = await stage();
    host.move({ cmd: 'move', energy: 'idle' });
    run(host, 2);
    row(host, 'play sleep');
    expect(run(host, 5).at(-1)!.energy).toBe('idle');
  });

  // The wake rows the book sends today. `SKILL play stand` never reaches the page on ccf68673: the book's `play` row
  // leaves out `stand` (the `land` row covers it), and `improvise` takes no `energy` step, so the daemon refuses
  // both of the card's forms. That half is the book's (see the card); these are its own forms of the same orders.
  for (const wake of ['land', 'land calm', 'improvise land']) {
    it.skipIf(!dragonPresent)(`asleep at idle, "SKILL ${wake}" wakes it within 15 s and it stays awake from t+15 s to t+30 s`, { timeout: 180_000 }, async () => {
      const host = await stage();
      host.move({ cmd: 'move', energy: 'lively' });
      run(host, 12);
      row(host, 'energy idle'); row(host, 'play sleep');
      const before = run(host, 25);
      expect(before.at(-1)!.activity, 'was not asleep yet').toMatch(ASLEEP);
      for (const a of row(host, wake)) expect(a.outcome, a.reason).not.toBe('refused');
      const up = run(host, 15), after = run(host, 15, 15);
      expect(first(up, AWAKE), 'stayed asleep').not.toBeNull();
      expect(after.find((s) => ASLEEP.test(s.activity)) ?? null, 'fell asleep again').toBeNull();
    });
  }
});
