// The authoring pipeline's stride lock carried into Nakama behind the engine
// option `travelUse` ('lock' the default since card C2b; 'clips' the way back). On a bare engine with the real 200 clip dragon: the gaits are data, the
// switch lands on the old gaits, goTo straight and turning walks there on the lock, a start is made on a start moment and
// a stop on a stop moment, C1's turn rows hold on the lock, and the walk-to-trot slide is measured against the authoring pipeline's.
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { readManifest } from '../../package/manifestV2.ts';
import { seededRandom } from '../../machine.ts';
import { V2Engine } from '../engine.ts';
import { LEASH_HOME_STOP_S } from '../body.ts';
import { turnTableFor } from '../turn/table.ts';
import { gaitClips, gaitTableFor } from './table.ts';
import { FPS, say, stage } from '../../../stage/host/marksV2.testkit.ts';
import { obsPresenter } from '../../../stage/presenters/obsPresenter.ts';
import { StageHost } from '../../../stage/host/stageHost.ts';

const STONE = JSON.parse(readFileSync(new URL('../../../../../../../library/worlds/obs_stage_stone/scene.json', import.meta.url), 'utf8'));
const DRAGON_DIR = new URL('../../../../../../../library/companions/winged-quadruped/dragon/', import.meta.url);
const MAN = readManifest(JSON.parse(readFileSync(new URL('companion.json', DRAGON_DIR), 'utf8'))).value!;
const G = gaitTableFor('dragon')!, TT = turnTableFor('dragon')!;
const D2R = Math.PI / 180, STEP = 1 / 60;
const frac = (p: number) => p - Math.floor(p);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const glb = async (url: URL) => { const b = readFileSync(url); return new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, ''); };

let clips: Map<string, THREE.AnimationClip>;
const MODEL = new URL(`clips/${readdirSync(new URL('clips/', DRAGON_DIR)).sort()[0]!}`, DRAGON_DIR);
beforeAll(async () => {
  clips = new Map();
  await Promise.all(MAN.clips.map(async (c) => { const clip = (await glb(new URL(c.file, DRAGON_DIR))).animations[0]!; clip.name = c.name; clips.set(c.name, clip); }));
}, 300_000);
const engine = async (o: { travelUse?: 'lock' | 'clips'; turnUse?: string } = {}) => new V2Engine(MAN, clips, (await glb(MODEL)).scene, { random: seededRandom(7), ...o });

/** A bare engine on the lock, standing still facing `yawDeg`, settled. k: actor units per metre of the authoring pipeline. */
async function bare(yawDeg: number) {
  const e = await engine({ travelUse: 'lock' }), b = e.body;
  e.hold(true); b.alive.on = false; b.actor.yaw = yawDeg * D2R;
  for (let i = 0; i < 30; i++) e.update(STEP);
  return { e, b, L: e.travel!.lock, k: e.object.scale.y };
}

/** Walks to a point `far` metres (the authoring pipeline's) off at `goalYawDeg`, in `gait`; per tag the seconds and the slide (the authoring pipeline's gaitProof read). */
async function walkRow(yawDeg: number, goalYawDeg: number, far: number, gait?: string) {
  const { e, b, L, k } = await bare(yawDeg), TR = e.travel!, M = e.turn!.meter;
  M.reset();
  const x0 = b.actor.x, z0 = b.actor.z, gy = goalYawDeg * D2R, gx = x0 + Math.sin(gy) * far * k, gz = z0 + Math.cos(gy) * far * k;
  let arrived = false, startPhi: number | null = null, frozenPhi: number | null = null, t = 0;
  const order: string[] = [], secs: Record<string, number> = {};
  e.goTo({ x: gx, z: gz, ...(gait ? { gait } : {}), then: () => { arrived = true; } });
  for (; t < 40 && !(arrived && !TR.active); t += STEP) {
    e.update(STEP);
    const tag = TR.active ? L.tag() : 'rest';
    if (order[order.length - 1] !== tag) order.push(tag);
    secs[tag] = (secs[tag] ?? 0) + STEP;
    if (L.st === 'start' && startPhi === null) startPhi = L.phi;
    if (L.frozen && frozenPhi === null) frozenPhi = L.phi;
  }
  const rep = M.report(), miss = Math.hypot(b.actor.x - gx, b.actor.z - gz) / k;
  return { e, L, TR, arrived, t: +t.toFixed(2), order, secs, rep, miss_m: +miss.toFixed(3), startPhi, frozenPhi, yawErrDeg: Math.abs(wrap(Math.atan2(gx - x0, gz - z0) - b.actor.yaw)) / D2R };
}

describe('the gaits are data per companion, and the switch lands on the old gaits', () => {
  it("holds the authoring pipeline's stride-lock numbers as ported, not retuned, with gaits.use old", () => {
    expect(G.cast).toMatchObject({ fadeIn: 0.16, startHold: 0.35, fadeOut: 0.2, stopEase: 0.22, stopMinRate: 0.3, stopLead: 0.06, gaitFade: 0.28, runMinDist: 1.5, walkBeforeRun: 0.45, steerGain: 4, maxCurvature: 0.9, reTurnDeg: 70, changeAgree: 0.7, turnRate: 1.4 });
    expect(G.cast.contact.paceTolerance).toBe(0.35);
    expect(G.gaits.use).toBe('old');
    expect(G.gaits.v2).toEqual({ clips: { walk: 'walk_v2', trot: 'trot_v2' }, startOnLift: 0.5, align: { run: 0.11, trot: 0.375 } });
    expect(G.intoWalk).toEqual({ preDeg: 40, preLin: 0.6, carryDeg: 14, gestureFade: 0.08, startFit: { agreeWeighsM2: 1 } });
    expect(G.ground).toMatchObject({ stop: 0.04, trotMinDist: 0.9, runMinDist: 1.5, settle: 0.5, slowest: 0.2, giveUp: 12 });
    expect(gaitTableFor('fox')?.gaits.use).toBe('old'); // card no-foot-slide: the fox's gaits are data too
    expect(gaitTableFor('no-such-companion')).toBeNull(); // a companion with no file keeps the clip cards
  });
  it('v2 is the switch: without a road in the package it lands on the old walk, trot and run; with one it lays walk_v2 and trot_v2 over them', () => {
    const loco = { walk: MAN.locomotion.walk!, run: MAN.locomotion.run!, trot: { clip: 'trot' } }; // the trot role: the package's gait clip `trot` (the contract has no trot)
    expect(gaitClips(G, loco, 'old')).toEqual({ clips: { walk: 'walk', trot: 'trot', run: 'run' }, set: null });
    expect(gaitClips(G, loco, 'v2')).toEqual({ clips: { walk: 'walk', trot: 'trot', run: 'run' }, set: null }); // the package names walk, trot, run: no road for v2
    const road = { ...loco, walk: { clip: 'walk_v2' }, trot: { clip: 'trot_v2' } };
    const v2 = gaitClips(G, road, 'v2');
    expect(v2.clips).toEqual({ walk: 'walk_v2', trot: 'trot_v2', run: 'run' });
    expect(v2.set).toBe(G.gaits.v2);
  });
});

describe('travelUse: the lock is the default (card C2b), clips the way back', () => {
  it('a default engine and one asked for the lock build it on the old gaits; one asked for clips has no stride lock', async () => {
    const d = await engine(), c = await engine({ travelUse: 'clips' }), l = await engine({ travelUse: 'lock' });
    expect(d.travel).not.toBeNull(); expect(d.body.travel).toBe(d.travel); expect(d.turn!.driver).toBe(d.travel);
    expect(c.travel).toBeNull(); expect(c.body.travel).toBeNull(); expect(c.turn!.driver).toBeNull();
    expect(l.travel).not.toBeNull(); expect(l.body.travel).toBe(l.travel); expect(l.turn!.driver).toBe(l.travel);
    expect(l.travel!.use).toBe('old');
    expect(l.travel!.clips).toEqual({ walk: 'walk', trot: 'trot', run: 'run' });
    expect(l.travel!.lock.pivot).toEqual([0, 0]); // the pivot stays on the origin
  }, 300_000);
  it('without leg data (the turn set to old: no legs, no stepped turn) the lock is never built: the clip cards carry it', async () => {
    const e = await engine({ travelUse: 'lock', turnUse: 'old' });
    expect(e.turn).toBeNull(); expect(e.travel).toBeNull(); expect(e.body.travel).toBeNull();
  }, 120_000);
});

describe('goTo on the stride lock (criterion 1)', () => {
  it('straight: starts on a start moment, walks, stops on a stop moment, arrives where it was sent; the legs moved it', async () => {
    const r = await walkRow(90, 90, 1.5);
    const W = r.L.RM.walk;
    console.log('C2-STRAIGHT ' + JSON.stringify({ t: r.t, order: r.order, secs: r.secs, miss_m: r.miss_m, startPhi: r.startPhi, frozenPhi: r.frozenPhi, starts: W.starts, stops: W.stops, slide: r.rep }));
    expect(r.arrived).toBe(true);
    expect(r.TR.n).toMatchObject({ taken: 1, arrived: 1, stuck: 0 });
    expect(r.order).toEqual(expect.arrayContaining(['start', 'walk straight', 'stop']));
    expect(r.order).not.toContain('turn in place');
    expect(r.startPhi).toBeCloseTo(W.starts[0]!.phase, 6); // the start is made on the walk's first start moment
    expect(W.stops.some((s) => Math.abs(wrap((frac(r.frozenPhi!) - s.phase) * 2 * Math.PI)) < 1e-6)).toBe(true); // and the stop on one of its stop moments
    expect(r.miss_m).toBeLessThanOrEqual(0.15); // within the stop and the half stride the stop moment chooses from
  }, 300_000);
  it('turning: well off the nose it steps round on the spot, carries the last of the turn into the walk (T3, startFit), then walks there', async () => {
    const r = await walkRow(0, 90, 1.5);
    console.log('C2-TURNING ' + JSON.stringify({ t: r.t, order: r.order, secs: r.secs, miss_m: r.miss_m, fit: r.TR.T3.fit, slide: r.rep }));
    expect(r.arrived).toBe(true);
    expect(r.order[0]).toBe('turn in place');
    expect(r.order).toEqual(expect.arrayContaining(['start', 'stop']));
    expect(r.TR.T3.fit).not.toBeNull(); // the walk's start was fitted to the feet the turn left
    expect(r.miss_m).toBeLessThanOrEqual(0.15);
    expect(r.rep['turn in place']!.mm_per_s).toBeLessThanOrEqual(TT.slideLimit.mmPerSecond);
    expect(r.rep['turn in place']!.worst_mm_one_plant).toBeLessThanOrEqual(TT.slideLimit.worstMmOnePlant);
  }, 300_000);
  it('a goal a little off the nose is walked to on an arc (no turn on the spot), the heading turned only as fast as the feet allow', async () => {
    const r = await walkRow(90, 70, 1.5);
    console.log('C2-ARC ' + JSON.stringify({ t: r.t, order: r.order, miss_m: r.miss_m }));
    expect(r.arrived).toBe(true);
    expect(r.order).not.toContain('turn in place');
    expect(r.order).toContain('walk turning');
    expect(r.miss_m).toBeLessThanOrEqual(0.15);
  }, 300_000);
  it('a goal taken away mid-walk: it stops on a stop moment where it is and lets go, its then not called', async () => {
    const { e, L } = await bare(90), TR = e.travel!;
    let called = false;
    e.goTo({ x: e.body.actor.x + 3 * e.object.scale.y, z: e.body.actor.z, then: () => { called = true; } });
    for (let i = 0; i < 90; i++) e.update(STEP);
    expect(L.st).toBe('move');
    e.stopGoing();
    let frozen: number | null = null;
    for (let i = 0; i < 60 * 5 && TR.active; i++) { e.update(STEP); if (L.frozen && frozen === null) frozen = L.phi; }
    expect(TR.active).toBe(false);
    expect(called).toBe(false);
    expect(TR.n.cut).toBe(1);
    expect(L.RM.walk.stops.some((s) => Math.abs(wrap((frac(frozen!) - s.phase) * 2 * Math.PI)) < 1e-6)).toBe(true);
  }, 300_000);
});

describe("C1's turn rows again, on the lock (criterion 4)", () => {
  it('a turn on the spot (C1 face) and a turn into a walk (the lock) each hold the slide limits, the origin still on its spot in the turn', async () => {
    const out: Record<string, unknown>[] = [];
    for (const [name, yaw, goal] of [['quarter on the spot', 90, 0], ['half on the spot', 180, 0]] as const) {
      const { e, b } = await bare(yaw), T6 = e.turn!; T6.meter.reset();
      expect(T6.face(() => goal * D2R)).toBe(true);
      for (let i = 0; i < 60 * 8 && T6.busy; i++) e.update(STEP);
      const s = T6.meter.report()['turn in place']!;
      out.push({ turn: name, slide_mm_s: s.mm_per_s, worst: s.worst_mm_one_plant, origin_mm: Math.round(Math.hypot(b.actor.x, b.actor.z) * 1000), ended_deg: Math.round(b.actor.yaw / D2R) });
      expect(s.mm_per_s).toBeLessThanOrEqual(TT.slideLimit.mmPerSecond); expect(s.worst_mm_one_plant).toBeLessThanOrEqual(TT.slideLimit.worstMmOnePlant);
      expect(Math.hypot(b.actor.x, b.actor.z)).toBe(0);
    }
    for (const [name, yaw, goal] of [['quarter into a walk', 0, 90], ['half into a walk', -90, 90]] as const) {
      const r = await walkRow(yaw, goal, 1.5), s = r.rep['turn in place']!;
      out.push({ turn: name, slide_mm_s: s.mm_per_s, worst: s.worst_mm_one_plant, secs: r.secs, fit: r.TR.T3.fit });
      expect(r.arrived).toBe(true);
      expect(s.mm_per_s).toBeLessThanOrEqual(TT.slideLimit.mmPerSecond); expect(s.worst_mm_one_plant).toBeLessThanOrEqual(TT.slideLimit.worstMmOnePlant);
    }
    console.log('C2-TURN-ROWS ' + JSON.stringify(out));
  }, 600_000);
});

describe('the walk-to-trot slide, measured on the old gaits (criterion 3)', () => {
  it("each gait across the floor (the authoring pipeline's gaitProof: 3.9 m, from facing along it); the gait change's mm a second beside the authoring pipeline's 147 (old) and 23 (v2)", async () => {
    const AUTHORING = { trot: { old: 147, v2: 23 } } as const, rows: Record<string, unknown>[] = [];
    let trotChange = -1;
    for (const gait of ['walk', 'trot', 'run'] as const) {
      const r = await walkRow(90, 90, 3.9, gait === 'trot' ? 'trot' : MAN.locomotion[gait]!.clip), ch = r.rep['gait change'];
      const R = r.TR.tables[gait]!;
      rows.push({ gait, clip_floor_mm_s: R.floorMmPerS, ground_share: R.groundShare, starts: R.starts.length, stops: R.stops.length, align: gait === 'walk' ? null : r.L.align, t: r.t, order: r.order.join(' > '), arrived: r.arrived, miss_m: r.miss_m, by_state: Object.fromEntries(Object.entries(r.rep).map(([k, v]) => [k, { s: v.seconds, slide_mm_s: v.mm_per_s, worst: v.worst_mm_one_plant }])), ...(gait === 'trot' ? { authoring_gait_change_mm_s: AUTHORING.trot } : {}) });
      expect(r.arrived, gait).toBe(true);
      if (gait !== 'walk') expect(ch, `${gait} changes gait`).toBeDefined();
      if (gait === 'trot') trotChange = ch!.mm_per_s;
    }
    console.log('C2-GAITS ' + JSON.stringify(rows));
    console.log('C2-WALK-TO-TROT ' + JSON.stringify({ nakama_old_mm_s: trotChange, authoring_old_mm_s: AUTHORING.trot.old, authoring_v2_mm_s: AUTHORING.trot.v2 }));
    expect(trotChange).toBeGreaterThan(0);
    expect(trotChange).toBeLessThanOrEqual(AUTHORING.trot.old * 1.5); // a guard, not a tuning: the old gaits change near the authoring pipeline's figure
  }, 600_000);
});

/** A braked goal (an ordered place, card C2b ruling a) `far` metres (the authoring pipeline's) straight ahead: the furthest it ever got along the way, and the gaits seen. */
async function brakedRow(far: number, gait: 'walk' | 'run', brake = true) {
  const { e, b, k } = await bare(0), TR = e.travel!;
  const x0 = b.actor.x, z0 = b.actor.z, gz = z0 + far * k;
  let arrived = false, most = -Infinity, t = 0;
  const seen: string[] = [];
  e.goTo({ x: x0, z: gz, gait, ...(brake ? { brake: true } : {}), then: () => { arrived = true; } });
  const took = TR.active || b.goal !== null;
  for (; t < 40 && !(arrived && !TR.active); t += STEP) {
    e.update(STEP);
    most = Math.max(most, (b.actor.z - z0) / k);
    const c = e.state.clip;
    if (TR.active && seen[seen.length - 1] !== c) seen.push(c);
  }
  return { arrived, took, past_m: +(most - far).toFixed(4), short_m: +(far - (b.actor.z - z0) / k).toFixed(3), seen, taken: TR.n.taken };
}

describe('card C2b: the lock is the ground travel; an ordered place is never passed (ruling a)', () => {
  it('a braked walk and a braked run stop short of their point, never past it; the run starts on the walk and comes down to it', async () => {
    const rows = [await brakedRow(1.0, 'walk'), await brakedRow(1.3, 'walk'), await brakedRow(2.6, 'run'), await brakedRow(3.4, 'run')];
    for (const r of rows) {
      expect(r.arrived).toBe(true);
      expect(r.taken).toBe(1); // the lock carried it
      expect(r.past_m).toBeLessThanOrEqual(1e-6); // never past the point along the way
      expect(r.short_m).toBeLessThan(0.3); // and it got there (short by its stop and a part of a stride)
    }
    for (const r of rows.slice(2)) { const g = r.seen.filter((c) => c !== MAN.base); expect(g).toEqual(['walk', 'run', 'walk']); } // the feet settle on the stand after
  }, 300_000);
  it('an ordered run too short for the lock to reach its run, and a take-off walk, are left to the clip cards', async () => {
    const { e, b, k } = await bare(0), TR = e.travel!, a = b.actor;
    const at = (m: number) => ({ x: a.x, z: a.z + m * k, stop: 0 });
    expect(TR.can({ ...at(1.4), gait: 'run', brake: true })).toBe(false); // under runMinDist plus the walk-up: run on the clip card
    expect(TR.can({ ...at(1.4), gait: 'run' })).toBe(true); // unordered: the authoring pipeline's lock walks it
    expect(TR.can({ ...at(3.4), gait: 'run', brake: true })).toBe(true);
    expect(TR.can({ ...at(1.0), gait: 'walk', brake: true })).toBe(true);
    expect(TR.can({ ...at(1.0), gait: 'walk', clips: true })).toBe(false); // ruling (c): the take-off walk
  }, 300_000);
  it('the state reads the gait the lock carries it in, the leash reads its motion, and a body set down is let go', async () => {
    const { e, b, k } = await bare(0), TR = e.travel!;
    e.goTo({ x: b.actor.x, z: b.actor.z + 1.2 * k });
    let walked = false, moving = false;
    for (let i = 0; i < 60; i++) { e.update(STEP); if (TR.active && e.state.clip === 'walk' && e.state.place === 'walk') walked = true; if (TR.active && b.motion().speed > 0) moving = true; }
    expect(b.clipName).toBe(MAN.base); // the clip under it stays the stand
    expect(walked).toBe(true);
    expect(moving).toBe(true);
    expect(b.motion()).toEqual(TR.motion); // one interface: the lock's own numbers, no copy
    e.placeAt(0.3, 0, 0);
    expect(TR.active).toBe(false);
    e.update(STEP);
    expect(b.actor.x).toBeCloseTo(0.3, 6);
  }, 300_000);
});

/**
 * Bounce round 1 (C2b): the arrival settle (`body.settleOn`, up to SETTLE_REACH_S in SETTLE_S) moves the
 * body on to the stance's spot without its legs. Its foot slide, read by C1's meter on the frames the settle runs (its own
 * tag), against C1's limits: at leash home on the stone stage at 1920x1080 (a common stream size), and at the close-up on
 * 2560x1440.
 */
describe('card C2b: the arrival settle is walked on the feet (bounce round 1)', () => {
  const rows: Record<string, unknown>[] = [];
  /** Runs the stage until `done`, the meter tagging every frame the body's settle runs as `settle`; the settle's own reach is kept. */
  function settleRow(step: (dt: number) => void, e: V2Engine, done: () => boolean, seconds: number) {
    const M = e.turn!.meter, b = e.body, sample = M.sample.bind(M);
    let was = false, reach = 0, settles = 0, steps = 0;
    const H = e.turn!.hold;
    M.reset();
    M.sample = (dt, tag, moved) => sample(dt, was || b.settle ? 'settle' : tag, moved);
    for (let i = 0; i < seconds * FPS && !done(); i++) {
      const before = !!b.settle, n0 = H.settles;
      step(1 / FPS);
      if (before || b.settle) steps += H.settles - n0;
      if (b.settle && !before) { settles++; reach = Math.max(reach, Math.hypot(b.settle.x - b.actor.x, b.settle.z - b.actor.z) / e.object.scale.y); }
      was = !!b.settle;
    }
    M.sample = sample;
    return { settles, steps, reach_m: +reach.toFixed(3), rep: M.report() };
  }
  it('measured at leash home (stone, 1920x1080) and at the close-up (2560x1440): the lock hands each its last stretch', async () => {
    // Leash home: the stone stage's roam strip at 1920x1080 (restFromAir's stage, 0 m deep), read off the stage; then a bare engine on that strip,
    // off home, sent the leash's walk home as body.goHome lays it (its stop LEASH_HOME_STOP_S, the stance home at the heading
    // it has). The stage itself drops a goal it did not send, and goHome's own goal is read by the tour the stage holds off.
    const h0 = new StageHost(obsPresenter(STONE), new THREE.Object3D(), { log: () => undefined } as never), e0 = await engine();
    h0.attachEngine(e0); h0.layout({ widthPx: 1920, heightPx: 1080 }); h0.update(1 / FPS);
    const R = e0.body.roam!;
    expect(R.z[1] - R.z[0]).toBe(0); // the strip the settle was brought in for
    for (const [off, yaw] of [[-1.2, 90], [1.6, -90]] as const) {
      const { e, b } = await bare(yaw);
      e.setRoam(R);
      const B = b as unknown as { home(): { x: number; z: number }; S: number }, h = B.home();
      e.placeAt(h.x + off * e.object.scale.y, h.z, b.actor.y);
      e.update(STEP);
      e.goTo({ x: h.x, z: h.z, stop: LEASH_HOME_STOP_S * B.S, exact: true });
      const r = settleRow((dt) => e.update(dt), e, () => !b.settle && !e.travel!.active && b.goal === null, 20);
      rows.push({ row: `leash home ${off} m`, roam: R, settles: r.settles, steps: r.steps, reach_m: r.reach_m, settle: r.rep.settle, home_miss_mm: Math.round(Math.hypot(b.actor.x - h.x, b.actor.z - h.z) / e.object.scale.y * 1000) });
    }
    {
      const { host, e } = await stage('dragon', { scene: '2k Gaming', canvas: { w: 2560, h: 1440 }, marked: [] });
      host.setSize(1); host.layout({ widthPx: 2560, heightPx: 1440 }); host.update(1 / FPS);
      expect(say(host, 'SKILL distance close_up')[0]).toMatchObject({ outcome: 'accepted' });
      const r = settleRow((dt) => host.update(dt), e, () => host.moveState()?.hold != null && !e.going && !e.body.settle, 25);
      rows.push({ row: 'close-up 2560x1440', settles: r.settles, steps: r.steps, reach_m: r.reach_m, settle: r.rep.settle });
    }
    console.log('C2B-SETTLE ' + JSON.stringify(rows));
    for (const r of rows) expect(r.settles, `${r.row}: the lock handed the last of it to the settle`).toBe(1);
    for (const r of rows) expect(r.steps, `${r.row}: the feet stepped it`).toBeGreaterThan(0);
  }, 600_000);
  // Measured OVER on the first cut (leash home 604 and 622 mm/s, worst 195 and 200 mm; close-up 128.5 mm/s, worst 45.9 mm),
  // when the settle slid the planted feet. Since bounce round 1's go: the stance is the lock's own point, and the settle is
  // walked on C1's foot hold (travel.ts), its time by its distance.
  it('each settle stays under C1 limits, 20 mm/s and 20 mm one plant: the legs cover the last centimetres', () => {
    expect(rows.length).toBe(3);
    for (const r of rows) {
      const s = r.settle as { mm_per_s: number; worst_mm_one_plant: number };
      expect(s.mm_per_s, `${r.row} mm/s`).toBeLessThanOrEqual(TT.slideLimit.mmPerSecond);
      expect(s.worst_mm_one_plant, `${r.row} worst plant`).toBeLessThanOrEqual(TT.slideLimit.worstMmOnePlant);
    }
  });
});
