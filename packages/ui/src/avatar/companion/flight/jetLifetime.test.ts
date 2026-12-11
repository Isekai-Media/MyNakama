import { describe, expect, it } from 'vitest';
import { Quaternion } from 'three';
import { CompanionMachine } from '../machine.ts';
import { FLYER_HELD, FLYER_LIFT, flyerData } from '../testkit/flyer.ts';
import { planJet } from './jetCarrier.ts';

function fixture() {
  const data = flyerData(), held = new Map(FLYER_HELD);
  held.set('fly_roll', 4); held.set('reaction', 1);
  const m = new CompanionMachine(data, held, () => 0, { lift: FLYER_LIFT });
  m.start(); m.setLife(false);
  const f = m.maneuverFlight!;
  const plan = planJet({ clip: 'fly_roll', duration: 4, body: { center: { x: 0, y: 0.5, z: 0 }, radius: 0.2 }, keys: [{ time: 0, rotation: new Quaternion().toArray() }, { time: 4, rotation: new Quaternion().toArray() }] }, f.cruise!.clip, { x: 0, y: 0.2, z: 0 }, Math.PI / 2, 0.1, 0.4, 0.4, 0.4);
  return { m, plan };
}
describe('maneuver reservation lifetime', () => {
  for (const fps of [30, 60, 120]) it(`at ${fps} Hz the clip is whole and the queued alert waits for landing`, () => {
    const { m, plan } = fixture(), seen: string[] = [];
    expect(m.reserveManeuver(plan)).toEqual({ ok: true });
    expect(m.directFlyTo(0, 1).ok).toBe(false);
    expect(m.flyIn(4, 0)).toBeNull();
    m.relocate(4, 0);
    expect(m.placement.x).toBe(0);
    let asked = false, begun = -1, ended = -1;
    for (let i = 0; i < fps * 90; i++) {
      for (const play of m.step(1 / fps)) {
        seen.push(play.clip);
        if (play.clip === 'fly_roll') begun = play.at;
        if (begun >= 0 && ended < 0 && play.clip === plan.cruise) ended = play.at;
      }
      if (!asked && m.maneuverState?.phase === 'clip') {
        asked = true;
        expect(m.pick('reaction').outcome).toBe('queued');
        m.headHome(true); m.direct({ kind: 'clip', clip: 'reaction' });
        m.setRange('ground'); m.setTempo({ flightDepth: [2, 3] });
        expect(m.rangeInEffect).toBe('everywhere');
      }
      if (seen.includes('reaction')) break;
    }
    expect(asked).toBe(true);
    expect(ended - begun).toBeCloseTo(4, 8);
    expect(seen.indexOf('reaction')).toBeGreaterThan(seen.indexOf(m.data.behaviour.flight!.clips.land));
    expect(m.maneuverState).toBeNull();
    expect(m.rangeInEffect).toBe('ground');
    expect(m.flightDepth).toEqual([2, 3]);
  });
  it('an alert before takeoff cancels the reservation instead of losing or delaying the alert', () => {
    const { m, plan } = fixture();
    expect(m.reserveManeuver(plan).ok).toBe(true);
    expect(m.pick('reaction').outcome).toBe('playing');
    expect(m.maneuverState).toBeNull();
    expect(m.pendingDirective).toBe(false);
  });
});
