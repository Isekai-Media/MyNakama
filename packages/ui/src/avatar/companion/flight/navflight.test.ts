// The navigator's moves in the state machine: a targeted short flight (take off, climb to the cruise height, turn, drift
// across in the hover clip, settle to the landing height, land), and a fall with its landing (a drop or a vanished ledge).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { readCompanion, type CompanionData } from '../behaviour.ts';
import { CompanionMachine, seededRandom, type Play } from '../machine.ts';

const card = JSON.parse(readFileSync(new URL('../../../../../../packages/ui/src/avatar/companion/fixtures/legacy-d3/creature.json', import.meta.url), 'utf8'));
const D3: CompanionData = readCompanion(card).data!;
const HELD = new Map<string, number>(Object.entries({
  stand_idle: 8, tail_flick: 4, walk_forward: 0.667, hover: 4, stand_to_hover: 2, hover_to_stand: 4, hover_to_fly: 3, fly_to_hover: 3,
  fly_forward: 4, sit_idle: 8, lie_idle: 8, stand_to_sit: 5.5, sit_to_stand: 4, stand_to_lie: 6.4, lie_to_stand: 4, react_chirp: 4,
}));
const WIDE = { walk: { x: [-4, 4] as [number, number], z: [-0.25, 0.25] as [number, number] }, flight: { bounds: { x: [-3.5, 3.5] as [number, number], y: [0.3, 3] as [number, number], z: [-0.25, 0.25] as [number, number] }, landBounds: { x: [-3.5, 3.5] as [number, number], z: [-0.25, 0.25] as [number, number] } } };
const make = () => { const m = new CompanionMachine(D3, HELD, seededRandom(1), { lift: 0.52 }); m.setBounds(WIDE); m.setLife(false); m.start(); return m; };
const run = (m: CompanionMachine, seconds: number) => { const plays: Play[] = []; for (let t = 0; t < seconds; t += 1 / 30) plays.push(...m.step(1 / 30)); return plays; };

describe('flyTo: a short targeted flight', () => {
  it('takes off, climbs to the cruise height, drifts across to the point, settles to the landing height and lands', () => {
    const m = make();
    m.direct({ kind: 'flyTo', x: 2, z: 0, cruise: 1.2, land: 0.9 });
    let peak = -Infinity;
    const plays: Play[] = [];
    for (let t = 0; t < 90; t += 1 / 30) { plays.push(...m.step(1 / 30)); peak = Math.max(peak, m.placement.y); }
    const reasons = plays.map((p) => p.reason);
    expect(reasons).toEqual(expect.arrayContaining(['takeoff', 'hover', 'land', 'return']));
    expect(m.state.flying).toBe(false);
    expect(m.placement.x).toBeCloseTo(2, 1);
    expect(peak).toBeCloseTo(1.2, 2);
    expect(m.placement.y).toBeCloseTo(0.9, 6); // it landed 0.9 above where it took off
    expect(m.takeAltitude()).toBeCloseTo(0.9, 6); // the stage folds it into the new surface's stand height
    expect(m.placement.y).toBe(0);
    expect(m.idle).toBe(true);
  });

  it('without a flight it is dropped (the navigator only asks when the stage has room)', () => {
    const m = make();
    m.setBounds({ walk: WIDE.walk, flight: null });
    m.direct({ kind: 'flyTo', x: 2, z: 0, cruise: 1, land: 1 });
    run(m, 20);
    expect(m.placement.x).toBe(0);
    expect(m.idle).toBe(true);
  });

  it('an alert mid-flight waits for the landing, then the reaction plays', () => {
    const m = make();
    m.direct({ kind: 'flyTo', x: 2, z: 0, cruise: 1, land: 0 });
    run(m, 12);
    expect(m.state.flying).toBe(true);
    expect(m.interrupt('follow').outcome).toBe('queued');
    const plays = run(m, 60);
    const land = plays.findIndex((p) => p.reason === 'land');
    expect(land).toBeGreaterThanOrEqual(0);
    expect(plays[land + 1]).toMatchObject({ clip: 'react_chirp' });
    expect(m.placement.x).toBeCloseTo(2, 1);
  });
});

describe('fall and land', () => {
  it('a fall cuts to the fall clip at once and loops; a landing plays the land clip, then the base loop', () => {
    const m = make();
    const fall = m.fall('hover');
    expect(fall).toMatchObject({ clip: 'hover', loop: true, atSeam: false, reason: 'fall' });
    expect(m.state.flying).toBe(true);
    run(m, 3);
    expect(m.state.clip).toBe('hover');
    const land = m.land('hover_to_stand');
    expect(land).toMatchObject({ clip: 'hover_to_stand', loop: false, reason: 'touchdown' });
    const plays = run(m, 6);
    expect(plays.map((p) => p.clip)).toEqual(['stand_idle']);
    expect(m.state.flying).toBe(false);
    expect(m.idle).toBe(true);
  });
  it('without a fall or land clip: it falls in the base pose and lands with no clip', () => {
    const m = make();
    expect(m.fall(null).clip).toBe('stand_idle');
    expect(m.land(null)).toMatchObject({ clip: 'stand_idle', reason: 'return' });
    expect(m.state.flying).toBe(false);
  });
});
