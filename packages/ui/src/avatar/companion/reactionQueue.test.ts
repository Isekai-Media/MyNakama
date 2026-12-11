import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CompanionActor } from '../companion/actor.ts';
import { ReactionQueue, validateEvents, type ReactionEvents, type ReactionTarget } from './reactionQueue.ts';
import { CompanionMachine } from '../companion/machine.ts';
import { FLYER_HELD, FLYER_LIFT, flyerData } from '../companion/testkit/flyer.ts';

const events: ReactionEvents = {
  queueLimit: 2,
  sets: { follow: { variants: ['event_follow_a', 'event_follow_b', 'event_follow_c'], cooldownSeconds: 10, transitionSeconds: 0.2, entry: 'immediate' } },
};
function rig(held = new Map([...FLYER_HELD, ...events.sets.follow!.variants.map((c) => [c, 1] as [string, number])])) {
  const data = flyerData();
  data.behaviour.events = events;
  const machine = new CompanionMachine(data, held, () => 0.3, { lift: FLYER_LIFT });
  machine.start();
  machine.setLife(false);
  const queue = new ReactionQueue(data.behaviour, held, {
    get state() { return machine.state; },
    interrupt: (kind, selection) => machine.interrupt(kind, selection),
  }, () => 0);
  const step = (seconds: number) => { for (let t = 0; t < seconds - 1e-8; t += 0.05) { machine.step(0.05); queue.update(0.05); } };
  return { machine, queue, step };
}
describe('event admission before the actor', () => {
  it('expires mention/follow only after 10 seconds and retains paid events indefinitely', () => {
    const b = flyerData().behaviour;
    const keys = ['mention', 'follow', 'sub_or_gift', 'raid', 'cheer'];
    b.events = { queueLimit: 5, sets: Object.fromEntries(keys.map((key) => [key, { ...events.sets.follow!, variants: ['a', 'b', 'c'].map((v) => `event_${key}_${v}`) }])) };
    const target: ReactionTarget = { state: { mode: 'interrupt', clip: 'current', queued: null }, interrupt: () => ({ outcome: 'ignored', reason: 'fixture' }) };
    const q = new ReactionQueue(b, FLYER_HELD, target);
    for (const key of keys) q.request(key);
    expect(q.snapshot().pending).toEqual(keys);
    q.update(10); expect(q.snapshot().expired).toBe(0);
    q.update(0.001);
    expect(q.snapshot()).toMatchObject({ pending: ['sub_or_gift', 'raid', 'cheer'], expired: 2, dropped: 0 });
    q.update(3600); expect(q.snapshot().expired).toBe(2);
    const copy = q.snapshot(); copy.pending.length = 0;
    expect(q.waiting).toBe(3);
  });
  it('counts a target refusal as a drop and validates expiration configuration', () => {
    const b = flyerData().behaviour; b.events = structuredClone(events);
    const target: ReactionTarget = { state: { mode: 'base', clip: 'stand_idle', queued: null }, interrupt: () => ({ outcome: 'dropped', reason: 'busy' }) };
    const q = new ReactionQueue(b, FLYER_HELD, target);
    q.request('follow'); expect(q.snapshot().dropped).toBe(1);
    for (const value of [-1, Infinity, '10']) expect(validateEvents({ ...events, sets: { follow: { ...events.sets.follow, expireSeconds: value } } }, b.interrupts).join()).toMatch(/expireSeconds/);
  });
  it('expires an admitted reaction still waiting for its entry without cutting a playing one', () => {
    const data = flyerData(); data.behaviour.events = structuredClone(events);
    data.behaviour.events.sets.follow!.entry = 'seam';
    data.behaviour.events.sets.follow!.expireSeconds = 1;
    const held = new Map([...FLYER_HELD, ['event_follow_a', 20]]);
    const clips = new Map([...held].map(([name, seconds]) => [name, new THREE.AnimationClip(name, seconds, [])]));
    const actor = new CompanionActor(new THREE.AnimationMixer(new THREE.Object3D()), clips, new CompanionMachine(data, held, () => 0));
    actor.setLife(false); actor.update(0.25);
    const q = new ReactionQueue(data.behaviour, held, actor, () => 0);
    q.request('follow');
    expect(q.snapshot().pending).toEqual(['follow']);
    for (let i = 0; i < 5; i++) { actor.update(0.25); q.update(0.25); }
    expect(q.snapshot()).toMatchObject({ pending: [], expired: 1, playing: null });
    for (let i = 0; i < 30; i++) { actor.update(0.25); q.update(0.25); }
    expect(actor.state.mode).toBe('base');
    data.behaviour.events.sets.follow!.entry = 'immediate';
    q.request('follow'); q.update(2);
    expect(q.snapshot()).toMatchObject({ expired: 1, playing: { variant: 'event_follow_a' } });
    expect(actor.cancelPendingReaction('event_follow_a')).toBe(false);
  });
  it('returns a detached snapshot of actual playback, cooldown and pending admission', () => {
    const r = rig();
    expect(r.queue.snapshot()).toEqual({ playing: null, pending: [], cooldownLeft: { follow: 0 }, dropped: 0, expired: 0 });
    r.queue.request('follow');
    r.queue.request('follow');
    r.queue.update(0.25);
    const snapshot = r.queue.snapshot();
    expect(snapshot.playing).toEqual({ kind: 'follow', variant: 'event_follow_a' });
    expect(snapshot.cooldownLeft.follow).toBe(9.75);
    expect(snapshot.dropped).toBe(1);
    snapshot.cooldownLeft.follow = -1;
    expect(r.queue.snapshot().cooldownLeft.follow).toBe(9.75);
    r.step(11);
    expect(r.queue.snapshot().playing).toBeNull();
    expect(r.queue.snapshot().cooldownLeft.follow).toBe(0);
  });
  it('stops reporting its event when another interrupt owns playback', () => {
    const b = flyerData().behaviour; b.events = events;
    const state: ReactionTarget['state'] = { mode: 'base', clip: 'stand_idle', queued: null };
    const target: ReactionTarget = { state, interrupt: (_kind, selection) => {
      state.mode = 'interrupt'; state.clip = selection!.clip;
      return { outcome: 'queued', reason: 'fixture' };
    } };
    const q = new ReactionQueue(b, new Map([...FLYER_HELD, ['event_follow_a', 1]]), target, () => 0);
    q.request('follow'); expect(q.snapshot().playing?.kind).toBe('follow');
    state.clip = 'other'; q.update(0);
    expect(q.snapshot().playing).toBeNull();
  });
  it('forwards the admitted variant through the actual actor and reports it exactly once at start', () => {
    const data = flyerData(); data.behaviour.events = events;
    const held = new Map([...FLYER_HELD, ...events.sets.follow!.variants.map((c) => [c, 1] as [string, number])]);
    const clips = new Map([...held].map(([name, seconds]) => [name, new THREE.AnimationClip(name, seconds, [])]));
    const actor = new CompanionActor(new THREE.AnimationMixer(new THREE.Object3D()), clips, new CompanionMachine(data, held, () => 0));
    const notices: Array<{ event: string; variant: string }> = [];
    const q = new ReactionQueue(data.behaviour, held, actor, () => 0, (notice) => notices.push(notice));
    expect(q.request('follow').outcome).toBe('playing');
    expect(actor.state.clip).toBe('event_follow_a');
    q.update(0.25); q.update(0.25);
    expect(notices).toEqual([{ event: 'follow', variant: 'event_follow_a' }]);
  });
  it('draws variants without immediate repeat and consumes the cooldown only when the clip starts', () => {
    const r = rig();
    expect(r.queue.request('follow').outcome).toBe('playing');
    expect(r.machine.state.clip).toBe('event_follow_a');
    expect(r.queue.request('follow').outcome).toBe('dropped');
    r.step(11);
    r.queue.request('follow');
    expect(r.machine.state.clip).toBe('event_follow_b');
  });
  it('uses the existing interrupt preference as the missing-clip fallback', () => {
    const r = rig(FLYER_HELD);
    r.queue.request('follow');
    expect(r.machine.state.clip).toBe('curious_tilt');
  });
  it('can change entry to the standing seam through data alone', () => {
    const r = rig();
    r.step(1);
    r.machine.data.behaviour.events = structuredClone(events);
    r.machine.data.behaviour.events.sets.follow!.entry = 'seam';
    expect(r.queue.request('follow').outcome).toBe('queued');
    r.step(2); expect(r.machine.state.mode).toBe('base');
    r.step(1.05); expect(r.machine.state.clip).toBe('event_follow_a');
  });
  it('honours enabled and cooldown overrides, including zero and reset to data', () => {
    const r = rig();
    r.queue.setPreferences({ follow: { enabled: false } });
    expect(r.queue.request('follow').outcome).toBe('ignored');
    r.queue.setPreferences({ follow: { enabled: true, cooldownSeconds: 0 } });
    r.queue.request('follow'); r.step(2); r.queue.request('follow');
    expect(r.machine.state.clip).toBe('event_follow_b');
    r.queue.setPreferences({ follow: { cooldownSeconds: null } });
    expect(r.queue.request('follow').outcome).toBe('dropped');
  });
  it('bounds the pending queue, coalesces aliases, and removing a disabled pending event frees its slot', () => {
    const b = flyerData().behaviour;
    b.interrupts = { follow: 'curious_tilt', sub: 'curious_tilt', resub: 'curious_tilt', raid: 'curious_tilt', cheer: 'curious_tilt' };
    b.events = { queueLimit: 2, sets: Object.fromEntries(['follow', 'sub_or_gift', 'raid', 'cheer'].map((key) => [key, { ...events.sets.follow!, variants: ['a', 'b', 'c'].map((v) => `event_${key}_${v}`) }])) };
    const target = { state: { mode: 'interrupt' as const, clip: 'existing', queued: null }, interrupt: () => ({ outcome: 'ignored' as const, reason: 'not used while busy' }) };
    const q = new ReactionQueue(b, FLYER_HELD, target);
    expect(q.request('sub').outcome).toBe('queued');
    expect(q.request('resub').outcome).toBe('dropped');
    expect(q.request('raid').outcome).toBe('queued');
    expect(q.request('cheer').outcome).toBe('dropped');
    expect(q.waiting).toBe(2);
    q.setPreferences({ raid: { enabled: false } });
    expect(q.request('cheer').outcome).toBe('queued');
    expect(q.waiting).toBe(2);
    expect(validateEvents(b.events, b.interrupts)).toEqual([]);
    expect(validateEvents({ ...events, queueLimit: 6 }, b.interrupts).join()).toMatch(/queueLimit/);
  });
  it('cuts a walk in immediately under the event fade, without changing placement', () => {
    const r = rig(); r.machine.direct({ kind: 'walk' });
    for (let n = 0; n < 200 && !r.machine.state.walking; n++) r.step(0.05);
    expect(r.machine.state.walking).toBe(true);
    r.step(0.1); const before = r.machine.placement;
    const result = r.queue.request('follow');
    expect(result.outcome).toBe('playing');
    if (result.outcome === 'playing') expect(result.play.fade).toBe(0.2);
    expect(r.machine.placement).toMatchObject({ x: before.x, y: before.y, z: before.z, heading: before.heading });
  });
  for (const mode of ['hover', 'fly', 'takeoff', 'land'] as const) it(`reacts after a safe landing from ${mode}, never during a takeoff/landing`, () => {
    const r = rig(); r.machine.direct({ kind: 'fly' });
    for (let n = 0; n < 4000 && r.machine.state.mode !== mode; n++) r.step(0.05);
    expect(r.machine.state.mode).toBe(mode);
    r.queue.request('follow');
    expect(r.machine.state.mode).not.toBe('interrupt');
    const modes: string[] = [];
    for (let n = 0; n < 4000 && r.machine.state.mode !== 'interrupt'; n++) { modes.push(r.machine.state.mode); r.step(0.05); }
    expect(modes).toContain('land');
    expect(r.machine.state.clip).toBe('event_follow_a');
    expect(r.machine.state.flying).toBe(false);
    r.step(2); expect(['base', 'turn']).toContain(r.machine.state.mode);
  });
});
