// The frozen seam (CompanionEngine) on the fox: each verb does what the seam's contract says, through the authoring pipeline's body.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { V2Engine, headJointName } from './engine.ts';
import { buildRoads, route } from './routes.ts';
import { foxClips, foxSkeleton } from './testkit.ts';

const fox = async () => { const { man, clips } = await foxClips(); return new V2Engine(man, clips, await foxSkeleton()); };
const run = (e: V2Engine, seconds: number, each?: () => void) => { for (let i = 0; i < seconds * 60; i++) { e.update(1 / 60); each?.(); } };
const seen = (e: V2Engine, seconds: number) => { const out: string[] = [e.state.clip]; run(e, seconds, () => { if (e.state.clip !== out[out.length - 1]) out.push(e.state.clip); }); return out; };

describe('routes', () => {
  it('the shortest road over transitions and blend pairs, the clips in order', async () => {
    const { man } = await foxClips();
    const roads = buildRoads(man);
    expect(route(roads, 'stand', 'stand')).toEqual([]);
    expect(route(roads, 'stand', 'sleep')).toEqual(['stand_to_sit', 'sit_to_lie', 'lie_to_sleep']);
    expect(route(roads, 'sleep', 'run')).toEqual(['wake', 'lie_to_sit', 'sit_to_stand', 'run']);
    expect(route(roads, 'stand', 'nowhere')).toBeNull();
  });
});

describe('CompanionEngine (v2)', () => {
  it('starts on its base, its tour on, every clip listed with its kind', async () => {
    const { man } = await foxClips();
    const e = await fox();
    expect(e.manifest).toBe(2);
    expect(e.id).toBe('fox');
    expect(e.state.clip).toBe('stand');
    expect(e.holding).toBe(false);
    // The shipped fox's own list (its companion.json), never a literal: a re-import that adds a clip needs no new pin.
    expect(e.clips.map((c) => c.name)).toEqual(man.clips.map((c) => c.name));
    expect(e.clips.map((c) => c.kind)).toEqual(man.clips.map((c) => c.kind));
    expect(e.clips.find((c) => c.name === 'walk')).toEqual({ name: 'walk', kind: 'gait', loop: true });
  });

  it('play: a clip by name on its road, the life held; unknown and no-road refused', async () => {
    const e = await fox();
    expect(e.play('nope')).toEqual({ ok: false, reason: 'unknown-clip' });
    expect(e.play('lie')).toEqual({ ok: true });
    expect(e.holding).toBe(true);
    expect(seen(e, 4)).toEqual(['stand', 'stand_to_sit', 'sit_to_lie', 'lie']); // the road's transitions chain straight through, as in the authoring pipeline
    expect(e.play('backflip')).toEqual({ ok: true });
    // Back on its base, the shipped fox's idle mix (`cycle.idles`, package 1.1.0) may start: only idle-mix clips follow.
    const back = seen(e, 6), { man } = await foxClips();
    expect(back.slice(0, 5)).toEqual(['lie', 'lie_to_sit', 'sit_to_stand', 'backflip', 'stand']);
    for (const c of back.slice(5)) expect(['stand', ...(man.cycle.idles ?? [])]).toContain(c);
  });

  it('goTo: turns on the spot, walks there, stops on its base and says so', async () => {
    const e = await fox();
    // The clip it arrives on, read at the arrival: after it, the shipped fox's idle mix (package 1.1.0) may play.
    let arrived = false, on = '';
    e.goTo({ x: -1.2, z: 0.4, then: () => { arrived = true; on = e.state.clip; } });
    const clips = seen(e, 12);
    expect(arrived).toBe(true);
    expect(clips[0]).toBe('stand');
    expect(clips).toContain('walk');
    expect(on).toBe('stand');
    expect(Math.hypot(e.state.x + 1.2, e.state.z - 0.4)).toBeLessThan(0.15);
  });

  it('alert: the companion\'s own reaction cuts in, a second waits, an unknown event plays the named default (finding 4), and the body goes back', async () => {
    const e = await fox();
    e.hold(true);
    // Each answer carries the alert's own `seq` (manifest-moods), so a queued alert is known when its reaction starts.
    expect(e.alert('follow')).toEqual({ outcome: 'playing', clip: 'event_follow', seq: 1 });
    expect(e.state.reacting).toBe(true);
    expect(e.play('sit')).toEqual({ ok: false, reason: 'reacting' });
    expect(e.alert('raid')).toEqual({ outcome: 'queued', seq: 2 });
    expect(e.alert('nothing')).toEqual({ outcome: 'queued', seq: 3 }); // finding 4 changed this pin on purpose: the named default, never silence
    // Since package 1.1.0 each kind names a list played in turn: raid's first dance, then the default's (follow's) second.
    const clips = seen(e, 10), { man } = await foxClips();
    const list = (k: string) => { const v = man.alerts.reactions[k]; return Array.isArray(v) ? v : [v!]; };
    expect(clips.slice(0, 4)).toEqual([list('follow')[0], list('raid')[0], list('follow')[1], 'stand']);
    expect(clips[0]).toBe('event_follow');
    expect(e.state.reacting).toBe(false);
  });

  it('alert: past the queue of five, an event is dropped', async () => {
    const e = await fox();
    e.alert('follow');
    for (let i = 0; i < 5; i++) expect(e.alert('cheer').outcome).toBe('queued');
    expect(e.alert('cheer')).toEqual({ outcome: 'dropped' });
  });

  it('hold: off starts the tour again from its first step; energy, loudness and the look target are recorded', async () => {
    const e = await fox();
    e.play('sit');
    run(e, 3);
    e.hold(false);
    expect(e.holding).toBe(false);
    expect(seen(e, 3)).toEqual(['sit', 'sit_to_stand', 'stand', 'look']);
    e.setEnergy('hyper');
    expect(e.energy).toBe('hyper');
    e.setLoudness(1.7, true);
    expect(e.loudness).toEqual({ level: 1, round: true });
    e.setLookTarget({ x: 1, y: 2, z: 3 });
    expect(e.lookTarget).toEqual({ x: 1, y: 2, z: 3 });
  });

  it('a stalled frame costs time, never state: one update advances at most 0.1 s', async () => {
    const e = await fox();
    e.update(5);
    expect(e.body.animator.action!.time).toBeCloseTo(0.1, 5);
  });
});

// The crown is the body's own, from its rig.
describe('CompanionEngine (v2): the crown the bubble rides', () => {
  it('is the look-at head joint raised to the manifest\'s height on the rest pose, and moves with the head', async () => {
    const { man } = await foxClips();
    const e = await fox(), v = new THREE.Vector3();
    expect(headJointName(man)).toBe(man.lookAt!.joints.at(-1)![0]);
    expect(e.crownAt(v)!.y).toBeCloseTo(man.scale.height, 5); // before a clip: the top of the standing body
    const rest = v.clone();
    e.goTo({ x: 0.4, z: 0 });
    for (let i = 0; i < 4 * 60; i++) e.update(1 / 60);
    expect(e.crownAt(v)!.x - rest.x).toBeGreaterThan(0.2);
  });
});
