// The startle fast path (the ruling, 2026-10-16): an alert while asleep or lying takes a fast edge straight up
// (named per posture in `postures.fastWake`), cutting in at once, and the reaction plays on its end. Without the clip the
// chain plays, with a load note. The idle rhythm never takes it; a non-alert kind (think) never does either.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { readCompanion, validateBehaviour, type CompanionData } from './behaviour.ts';
import { CompanionMachine, seededRandom, type Play } from './machine.ts';
import { BlinkLayer } from '../face/blink.ts';

const card = () => JSON.parse(readFileSync(new URL('../../../../../packages/ui/src/avatar/companion/fixtures/legacy-d3/creature.json', import.meta.url), 'utf8'));
const D3: CompanionData = readCompanion(card()).data!;
const BASE = new Map<string, number>(Object.entries({
  stand_idle: 8, curious_tilt: 4, look_around: 8, stretch_yawn: 4, sit_idle: 8, lie_idle: 8, stand_to_sit: 5.5, stand_to_lie: 6.4,
  tail_flick: 4, walk_forward: 0.667, wing_settle: 4, sit_to_lie: 4, lie_to_sit: 4, sit_to_stand: 4, hover: 4, stand_to_hover: 2,
  hover_to_stand: 4, hover_to_fly: 3, fly_to_hover: 3, lie_to_sleep: 8, sleep: 12, sleep_to_lie: 4, lie_to_stand: 4,
  fly_forward: 4, turn_in_place_left_90: 4, turn_in_place_right_90: 4, react_chirp: 4, react_attention: 4,
}));
const STARTLE = 1.5;
const WITH = new Map([...BASE, ['startle_up', STARTLE]]);

/** A machine resting in `posture` (life off, so it stays), `extra` seconds into its rest loop. */
function resting(held: ReadonlyMap<string, number>, posture: string, extra = 3) {
  const m = new CompanionMachine(D3, held, seededRandom(1), { lift: 0.52 });
  m.setLife(false);
  m.start();
  m.direct({ kind: 'posture', to: posture });
  for (let i = 0; i < 60 * 30 && !(m.state.posture === posture && m.state.mode === 'rest'); i++) m.step(1 / 30);
  for (let t = 0; t < extra; t += 1 / 30) m.step(1 / 30);
  expect(m.state.posture).toBe(posture);
  return m;
}
/** Seconds from the alert to its reaction starting, and every clip played in between. */
function alertToReaction(m: CompanionMachine, kind: string, reaction: string) {
  const r = m.interrupt(kind);
  const plays: Play[] = 'play' in r ? [r.play] : [];
  for (let t = 0; t < 60; t += 1 / 60) {
    for (const p of m.step(1 / 60)) { plays.push(p); if (p.clip === reaction) return { seconds: t + 1 / 60, plays, result: r }; }
  }
  return { seconds: Infinity, plays, result: r };
}

describe('the startle fast path', () => {
  for (const posture of ['sleep', 'lie']) it(`every admitted event wakes ${posture} with the fast edge and open eyes`, () => {
    for (const kind of ['mention', 'follow', 'sub_or_gift', 'raid', 'cheer']) {
      const m = resting(WITH, posture);
      const r = m.interrupt(kind, { clip: 'react_chirp', fadeSeconds: 0.25, immediate: true });
      expect(r.outcome, kind).toBe('startled');
      expect(m.state.clip, kind).toBe('startle_up');
      expect(BlinkLayer.asleep(m.data, m.state)).toBe(false);
      for (let i = 0; i < 89; i++) m.step(1 / 60);
      expect(m.state.clip).toBe('startle_up');
      m.step(1 / 60 + 1e-10);
      expect(m.state.clip).toBe('react_chirp');
    }
  });
  it('cuts a sleep fidget into the fast wake without waiting for its full clip', () => {
    const data = structuredClone(D3);
    data.behaviour.gapSeconds = [0.1, 0.1];
    data.behaviour.postures!.states.sleep!.fidgets = [{ clip: 'sleep_stir', weight: 1 }];
    const m = new CompanionMachine(data, new Map([...WITH, ['sleep_stir', 20]]), () => 0, { lift: 0.52 });
    m.start(); m.startIn('sleep');
    for (let i = 0; i < 1000 && m.state.mode !== 'fidget'; i++) m.step(0.05);
    expect(m.state.clip).toBe('sleep_stir');
    expect(m.interrupt('raid', { clip: 'react_chirp', fadeSeconds: 0.25, immediate: true }).outcome).toBe('startled');
    expect(m.state.clip).toBe('startle_up');
  });
  for (const posture of ['sleep', 'lie']) {
    it(`asleep or lying (${posture}): a raid cuts straight into the fast edge, and the reaction plays on its end`, () => {
      const m = resting(WITH, posture);
      const { seconds, plays, result } = alertToReaction(m, 'raid', 'react_chirp');
      expect(result.outcome).toBe('startled');
      expect(plays[0]).toMatchObject({ clip: 'startle_up', atSeam: false });
      expect(plays.map((p) => p.clip)).toEqual(['startle_up', 'react_chirp']);
      expect(seconds).toBeCloseTo(STARTLE, 1);
      expect(m.state.posture).toBe('stand');
    });
  }

  it('every alert-family kind startles; think (a reply starting) does not', () => {
    for (const kind of ['follow', 'sub', 'resub', 'giftsub', 'member', 'raid', 'host', 'mention', 'cheer', 'superchat']) {
      expect(resting(WITH, 'sleep').interrupt(kind).outcome, kind).toBe('startled');
    }
    expect(resting(WITH, 'sleep').interrupt('think').outcome).toBe('queued');
  });

  it('an alert during an edge into sleep waits for the edge, then startles from there', () => {
    const m = new CompanionMachine(D3, WITH, seededRandom(1), { lift: 0.52 });
    m.setLife(false);
    m.start();
    m.direct({ kind: 'posture', to: 'sleep' });
    for (let i = 0; i < 60 * 30 && m.state.clip !== 'lie_to_sleep'; i++) m.step(1 / 30);
    const { plays } = alertToReaction(m, 'follow', 'react_chirp');
    expect(plays.map((p) => p.clip)).toEqual(['startle_up', 'react_chirp']);
  });

  it('without the fast clip the chain plays (sleep_to_lie + lie_to_stand), with a load note', () => {
    const m = resting(BASE, 'sleep');
    expect(m.postureNotes.join()).toMatch(/fast wake.*startle_up/);
    const { plays, result } = alertToReaction(m, 'raid', 'react_chirp');
    expect(result.outcome).toBe('queued');
    expect(plays.map((p) => p.clip)).toEqual(['sleep_to_lie', 'lie_to_stand', 'react_chirp']);
  });

  it('the idle rhythm never takes it: a long life with every posture and no alert never plays the fast edge', () => {
    for (const seed of [1, 2, 3]) {
      const m = new CompanionMachine(D3, WITH, seededRandom(seed), { lift: 0.52 });
      m.start();
      const postures = new Set<string>();
      for (let t = 0; t < 3600; t += 1 / 10) {
        for (const p of m.step(1 / 10)) expect(p.clip).not.toBe('startle_up');
        postures.add(m.state.posture);
      }
      expect(postures.has('sleep')).toBe(true);
    }
  });

  it('sitting (fastWake.sit: sit_to_stand, under the startle ruling): sit_to_stand cuts in at once, so the wait no longer depends on the loop', () => {
    const times: number[] = [];
    for (let k = 0; k < 16; k++) {
      const m = resting(WITH, 'sit', (8 * k) / 16);
      times.push(alertToReaction(m, 'raid', 'react_chirp').seconds);
    }
    const mean = times.reduce((a, b) => a + b, 0) / times.length, max = Math.max(...times), min = Math.min(...times);
    console.log(`SIT alert to reaction over one sit_idle loop: min ${min.toFixed(2)} s, mean ${mean.toFixed(2)} s, max ${max.toFixed(2)} s (sit_to_stand ${BASE.get('sit_to_stand')} s, cut in at once)`);
    expect(max).toBeLessThanOrEqual(4.25);
    expect(max - min).toBeLessThan(0.05);
  });
});

describe('postures.fastWake as data', () => {
  it('the shipped card names startle_up for sleep and lie, and the alert kinds', () => {
    const p = card().behaviour.postures;
    expect(p.fastWake).toEqual({ sleep: 'startle_up', lie: 'startle_up', sit: 'sit_to_stand' });
    expect(p.fastWakeKinds).toEqual(expect.arrayContaining(['raid', 'mention', 'cheer', 'superchat']));
    expect(p.fastWakeKinds).not.toContain('think');
  });
  it('refuses a fast wake from a posture that does not exist, or one with no alert kinds', () => {
    const b = card().behaviour;
    b.postures.fastWake = { nap: 'startle_up' };
    expect(validateBehaviour(b).join()).toMatch(/fastWake/);
    const c = card().behaviour;
    delete c.postures.fastWakeKinds;
    expect(validateBehaviour(c).join()).toMatch(/fastWakeKinds/);
  });
});
