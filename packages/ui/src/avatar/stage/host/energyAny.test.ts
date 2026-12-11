// Card B3 "energy any": the energy "any" (the Studio's "All") is a value the body takes, the state line says so, and
// nothing it starts walks the dragon out of the picture. The stone world and the v2 dragon, driven by the requests
// the daemon sends for a book row (the same resolution the daemon makes, against the body's own registry), read the way
// the Dev Suite's `body-energy-any` journey reads the body: the state line over a time window, never one sample.
// On a6cbb7be the daemon dropped the row ("unknown energy": the registry had no `any`), and the walk past the left edge
// was the setup's `SKILL center` answer printed beside it. The literal 'any' is used here on purpose (no import of
// the fix), so the pin is red on the base by its assertions.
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

/** The journey's own book check (Dev Suite cases.json, body-energy-any). */
const BOOK = /\b(idle|calm|lively|hyper)\b[^\n]*\bany\b|\bany\b[^\n]*\b(idle|calm|lively|hyper)\b/;
const OUT = /out of view|past the (left|right) edge/;

async function stage() {
  const host = new StageHost(obsPresenter(STONE), new THREE.Object3D(), { log: () => undefined, random: seededRandom(3) } as never);
  host.setEnergy('calm', 'everywhere');
  const { man, clips } = await dragon();
  host.attachEngine(new V2Engine(man, clips, await skeleton(), { random: seededRandom(5) }));
  host.layout({ widthPx: 1920, heightPx: 1080 });
  run(host, 1);
  return host;
}
const req = (r: MoveRequest) => ({ cmd: 'move', [r.field]: r.name, ...(r.stay ? { stay: true } : {}) });
/** What the daemon sends for a skill line of the book; a row it cannot resolve sends nothing (the harness's "sent nothing"). */
const row = (host: StageHost, line: string) => {
  const [name = '', ...rest] = line.split(' ');
  const r = resolveSkill(SKILL_BOOK, { registry: host.moveRegistry(), seats: {}, locks: {} }, { row: name, arg: rest.join(' ') });
  if (!r.ok) return { sent: false as const, why: r.why, answers: [] };
  const steps = r.act.kind === 'steps' ? r.act.steps : r.act.kind === 'move' ? [r.act.request] : [];
  return { sent: true as const, why: '', answers: steps.map((s) => host.move(req(s))) };
};
type State = { t: number; zone: string; activity: string; energy: string; plays?: string; line: string };
function run(host: StageHost, seconds: number, from = 0): State[] {
  const out: State[] = [];
  for (let i = 0; i < Math.round(seconds * FPS); i++) {
    host.update(1 / FPS);
    const s = host.moveState()! as ReturnType<StageHost['moveState']> & { plays?: string };
    out.push({ t: from + (i + 1) / FPS, zone: s.zone, activity: s.activity, energy: s.energy, ...(s.plays ? { plays: s.plays } : {}), line: s.line });
  }
  return out;
}
/**
 * The journey's setup: lively, then the centre, then its 12 s wait. The dragon spawns at the centre on this stage, so it
 * is told to the left first: the centre is then a walk that holds until told, as the journey's answer was.
 */
async function atCentre() {
  const host = await stage();
  host.move({ cmd: 'move', energy: 'lively' });
  expect(host.move({ cmd: 'move', place: 'left' }).outcome).toBe('accepted');
  run(host, 10);
  const c = row(host, 'center');
  expect(c.answers.map((a) => `${a.outcome} (${a.reason})`)).toEqual(['accepted (runs to the centre)']);
  run(host, 12);
  return host;
}

describe('B3: the energy "any" is a value the body takes, and never walks it out of the picture (stone world, the v2 dragon)', () => {
  it.skipIf(!dragonPresent)('the body lists "any" among its energies, in words the Brain\'s book line names a level with', { timeout: 180_000 }, async () => {
    const host = await stage();
    const any = host.moveRegistry().energies?.find((e) => e.name === 'any');
    expect(any, 'no "any" in the registry').toBeDefined();
    expect(`energy ${any!.name}: ${any!.is}`).toMatch(BOOK);
  });

  it.skipIf(!dragonPresent)('"SKILL energy any" is sent, accepted, and the state line says any (playing lively) from t+0 to t+10 s', { timeout: 180_000 }, async () => {
    const host = await atCentre();
    const r = row(host, 'energy any');
    expect(r.sent, `sent nothing: ${r.why}`).toBe(true);
    expect(r.answers.map((a) => a.outcome)).toEqual(['accepted']);
    const w = run(host, 10);
    expect(w.filter((s) => s.energy !== 'any'), 'did not take "any"').toEqual([]);
    expect(w.every((s) => s.plays === 'lively' && /\bany \(lively now\)/.test(s.line))).toBe(true);
  });

  it.skipIf(!dragonPresent)('"any" starts no move: it stays at the centre, holding until told, and in view for 40 s', { timeout: 180_000 }, async () => {
    const host = await atCentre();
    const before = host.moveState()!;
    expect(before.zone).toBe('centre');
    const held = JSON.stringify((host as unknown as { moves?: { snapshot(): unknown } }).moves?.snapshot?.() ?? null);
    row(host, 'energy any');
    const w = run(host, 40);
    expect(w.filter((s) => OUT.test(s.line) || s.zone === 'out_of_view').slice(0, 1), 'left the picture').toEqual([]);
    expect(w.filter((s) => /^going to /.test(s.activity)).slice(0, 1), 'walked somewhere').toEqual([]);
    expect(w.filter((s) => s.zone !== 'centre').slice(0, 1), 'left the centre').toEqual([]);
    expect(JSON.stringify((host as unknown as { moves?: { snapshot(): unknown } }).moves?.snapshot?.() ?? null)).toBe(held);
  });

  it.skipIf(!dragonPresent)('under "any" the body picks another level by itself, and the line still says any', { timeout: 240_000 }, async () => {
    const host = await atCentre();
    row(host, 'energy any');
    const w = run(host, 75);
    expect(w.every((s) => s.energy === 'any')).toBe(true);
    const plays = new Set(w.map((s) => s.plays));
    expect(plays.size, `played only ${[...plays].join()}`).toBeGreaterThan(1);
    expect(w.filter((s) => OUT.test(s.line)).slice(0, 1), 'left the picture').toEqual([]);
  });

  it.skipIf(!dragonPresent)('a told level ends "any" and holds; the same Settings energy again keeps "any", a changed one ends it', { timeout: 180_000 }, async () => {
    const host = await atCentre();
    row(host, 'energy any');
    run(host, 10); // past the rate cap (MOVE_RATE_CAP: the setup took three of four)
    expect(row(host, 'energy calm').answers.map((a) => a.outcome)).toEqual(['accepted']);
    const told = run(host, 10);
    expect(told.every((s) => s.energy === 'calm' && s.plays === undefined)).toBe(true);
    row(host, 'energy any');
    host.setEnergy('calm', 'everywhere'); // the Settings energy it was told at the start: a range save, a reconnect
    expect(run(host, 2).every((s) => s.energy === 'any')).toBe(true);
    host.setEnergy('hyper', 'everywhere'); // the streamer changed it in Settings
    expect(run(host, 2).every((s) => s.energy === 'hyper')).toBe(true);
  });
});
