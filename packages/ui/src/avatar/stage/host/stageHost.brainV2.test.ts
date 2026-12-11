// Port S6a: the conversation brain drives the one v2 companion. Its moves (a manifest clip by name, a gait, a point),
// its energy and "hide" reach the fox through the stage's one v2 adapter (v2Commands.ts) and the same move lane a v1
// actor has. The fox's tracked files only.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { obsPresenter } from '../presenters/obsPresenter.ts';
import { StageHost } from './stageHost.ts';
import { COME_BACK, HIDE } from '../v2/v2Commands.ts';
import { HOLD_RELEASE_S } from '../moves/moveLane.ts';
import { V2Engine } from '../../companion/v2/engine.ts';
import { ENERGY_STAY_SCALE, IDLE_DAY_S } from '../../companion/v2/moods.ts';
import { BaseSet } from '../../companion/v2/baseSet.ts';
import type { CompanionManifest } from '@nakama/contracts/companion';
import { foxClips, foxSkeleton } from '../../companion/v2/testkit.ts';
import { seededRandom } from '../../companion/machine.ts';
import { inRoam } from '../../companion/behaviour.ts';
import { plainObsStage } from '../worlds.testkit.ts';

const WORLD = plainObsStage();
const FPS = 60;
/** The shipped fox with its mood pools taken out: the authored day, with no pool to draw from. */
/** No pools and no labels (the base set's draw would read the labels): the authored day's path. */
const NO_POOLS = (m: CompanionManifest): CompanionManifest => { const { moods: _moods, ...rest } = m as CompanionManifest & { moods?: unknown }; return { ...rest, clips: rest.clips.map(({ set: _set, ...c }) => c) } as CompanionManifest; };
type Line = { level: string; msg: string };
const stage = async (energy: 'idle' | 'calm' | 'lively' | 'hyper' = 'lively', edit?: (m: CompanionManifest) => CompanionManifest) => {
  const lines: Line[] = [];
  const host = new StageHost(obsPresenter(WORLD), new THREE.Object3D(), { log: (level: string, msg: string) => lines.push({ level, msg }) } as never);
  host.setEnergy(energy, 'everywhere');
  const { man: shipped, clips } = await foxClips();
  const man = edit ? edit(shipped) : shipped;
  const e = new V2Engine(man, clips, await foxSkeleton(), { random: seededRandom(3) });
  host.attachEngine(e);
  host.layout({ widthPx: 1920, heightPx: 1080 });
  return { host, e, man, lines };
};
const run = (host: StageHost, seconds: number, each?: () => void) => { for (let f = 0; f < seconds * FPS; f++) { host.update(1 / FPS); each?.(); } };
const until = (host: StageHost, done: () => boolean, seconds = 30) => { for (let f = 0; f < seconds * FPS && !done(); f++) host.update(1 / FPS); return done(); };

describe('S6a: the brain\'s raw moves reach a v2 companion through one adapter', () => {
  it('play / action by manifest clip name play that clip; an unknown name answers EnginePlay\'s reason, logged once, never a v1 path', async () => {
    const { host, e, lines } = await stage();
    const v2 = host.v2Commands!;
    expect(v2.play('dance')).toEqual({ ok: true, reason: 'plays dance' });
    expect(e.holding).toBe(true);
    expect(until(host, () => e.state.clip === 'dance')).toBe(true);
    expect(v2.play('moonwalk')).toEqual({ ok: false, reason: 'unknown-clip' });
    expect(v2.play('moonwalk')).toEqual({ ok: false, reason: 'unknown-clip' });
    expect(lines.filter((l) => l.msg.includes("'moonwalk' refused (unknown-clip)"))).toHaveLength(1);
    expect(host.companion).toBeNull(); // no v1 actor was ever made
  });

  it('a gait runs along the floor and stays in the frame; locomote goes to a point clamped into the walk region', async () => {
    const { host, e } = await stage();
    const walk = host.v2Frame!.walk!;
    expect(host.v2Commands!.play('run').ok).toBe(true);
    let out = 0;
    run(host, 6, () => { if (host.v2Presence?.where === 'outside') out++; });
    expect(out).toBe(0);
    expect(host.v2Commands!.goTo(99, 99)).toEqual({ ok: true, reason: 'walks to the nearest point inside the frame' });
    expect(until(host, () => !e.going)).toBe(true);
    expect(inRoam({ ...walk, x: [walk.x[0] - 0.1, walk.x[1] + 0.1], z: [walk.z[0] - 0.1, walk.z[1] + 0.1] }, e.state.x, e.state.z)).toBe(true);
    expect(e.state.x).toBeGreaterThan(0); // toward the asked side
    expect(host.v2Commands!.goTo(NaN, 0)).toEqual({ ok: false, reason: 'not a point' });
  });
});

describe('S6a: energy is real on a v2 body', () => {
  // The authored-day path on the fox with its pools taken out: the shipped fox carries pools since package 1.1.0.
  it('the fox (no mood pools): lively is the authored day, calm and hyper change its cadence, idle is a resting day', async () => {
    const { host, e, man } = await stage('lively', NO_POOLS);
    expect(e.body.steps).toBe(man.cycle.tour);
    host.setEnergy('hyper', 'everywhere');
    const loopStay = man.cycle.tour.findIndex((s) => s[1] > 0);
    expect(e.body.steps[loopStay]![1]).toBeCloseTo(man.cycle.tour[loopStay]![1] * ENERGY_STAY_SCALE.hyper);
    host.setEnergy('calm', 'everywhere');
    expect(e.body.steps[loopStay]![1]).toBeCloseTo(man.cycle.tour[loopStay]![1] * ENERGY_STAY_SCALE.calm);
    host.setEnergy('idle', 'everywhere');
    expect(e.body.steps).toEqual([[man.cycle.idle, IDLE_DAY_S.idle], ...man.cycle.rest.map((r) => [r, IDLE_DAY_S.rest]), [man.cycle.sleep!.loop, IDLE_DAY_S.sleep]]);
    const seen = new Set<string>();
    run(host, 40, () => seen.add(e.state.clip));
    expect([...seen].some((c) => ['run', 'sprint', 'backflip', 'zoomies'].includes(c))).toBe(false); // idle never runs
    expect(seen.has('sit') || seen.has('lie')).toBe(true);
  });
});

describe('S6a: "hide" and "come back" through the move lane', () => {
  it('hide goes off screen and holds until told (past any timed hold); other moves wait; come_back brings it home and its life back', { timeout: 120_000 }, async () => {
    const { host, e } = await stage('lively');
    run(host, 2);
    const reg = host.moveRegistry();
    expect(reg.actions.map((a) => a.name)).toEqual(expect.arrayContaining([HIDE, 'dance', 'sit', 'run']));
    expect(reg.actions.map((a) => a.name)).not.toContain(COME_BACK); // refused while it is on stage: never exported
    expect(reg.actions.map((a) => a.name)).not.toContain('stand_to_sit'); // a road between loops is not a move
    expect(host.move({ cmd: 'move', action: HIDE }).outcome).toBe('accepted');
    expect(until(host, () => host.v2Presence?.away === 'out')).toBe(true);
    let inside = 0;
    run(host, HOLD_RELEASE_S.lively * 2, () => { if (host.v2Presence?.where !== 'outside') inside++; });
    expect(inside).toBe(0);
    expect(host.moveState()?.hold).toBe('until told');
    expect(host.moveState()?.zone).toBe('off_screen');
    expect(host.move({ cmd: 'move', action: 'dance' })).toMatchObject({ outcome: 'refused', reason: 'it is off screen on purpose (come_back first)' });
    expect(host.v2Commands!.play('dance')).toEqual({ ok: false, reason: 'it is off screen on purpose (come_back first)' });
    expect(host.move({ cmd: 'move', action: COME_BACK }).outcome).toBe('accepted');
    expect(until(host, () => host.v2Presence?.away === null)).toBe(true);
    expect(host.v2Presence?.where).toBe('inside');
    expect(e.holding).toBe(false);
    expect(host.move({ cmd: 'move', action: 'dance' }).outcome).toBe('accepted'); // on stage again: moves start
  });

  it('energy through the lane reaches the v2 body', async () => {
    const { host, e, man } = await stage('lively');
    expect(host.move({ cmd: 'move', energy: 'idle' }).outcome).toBe('accepted');
    expect(e.energy).toBe('idle');
    // The shipped fox (package 1.1.0, labelled) draws Idle by the base set's rule: every step is one its Idle day may play.
    const allowed = new BaseSet(man).plays('idle', 'everywhere');
    expect(e.body.steps.length).toBeGreaterThan(0);
    for (const [clip] of e.body.steps) expect(allowed.has(clip), clip).toBe(true);
  });
});
