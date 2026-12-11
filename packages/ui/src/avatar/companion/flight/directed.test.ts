// The stage card's hooks into the state machine: bounds from the stage (recomputed on resize), directed moves (the
// return scripts and the showcase), the life switched off for a tour, and fly legs planned across a wide, shallow stage.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { readCompanion, type CompanionData } from '../behaviour.ts';
import { CompanionMachine, seededRandom, type Play } from '../machine.ts';
import { inArea } from './flight.ts';

// D3's shipped card and its clip lengths (prop.glb, 2026-10-16).
const card = JSON.parse(readFileSync(new URL('../../../../../../packages/ui/src/avatar/companion/fixtures/legacy-d3/creature.json', import.meta.url), 'utf8'));
const D3: CompanionData = readCompanion(card).data!;
const HELD = new Map<string, number>(Object.entries({
  stand_idle: 8, curious_tilt: 4, look_around: 8, stretch_yawn: 4, resting_idle: 8, sit_idle: 8, lie_idle: 8, stand_to_sit: 5.5,
  stand_to_lie: 6.4, tail_flick: 4, walk_forward: 0.667, wing_settle: 4, sit_to_lie: 4, lie_to_sit: 4, sit_to_stand: 4, hover: 4,
  stand_to_hover: 2, hover_to_stand: 4, hover_to_fly: 3, fly_to_hover: 3, lie_to_sleep: 8, sleep: 12, sleep_to_lie: 4,
  lie_to_stand: 4, fly_forward: 4, turn_in_place_left_90: 4, turn_in_place_right_90: 4, react_chirp: 4, react_attention: 4,
}));
const LIFT = 0.52;
const make = (seed = 1) => new CompanionMachine(D3, HELD, seededRandom(seed), { lift: LIFT });
/** A wide, shallow stage (a 2560-wide source, or D3 smaller than its default): room for a 4.2 u leg from the middle. */
const WIDE = { walk: { x: [-4.6, 4.6] as [number, number], z: [-0.25, 0.25] as [number, number] }, flight: { bounds: { x: [-4.5, 4.5] as [number, number], y: [0.3, 1.6] as [number, number], z: [-0.25, 0.25] as [number, number] }, landBounds: { x: [-4.5, 4.5] as [number, number], z: [-0.25, 0.25] as [number, number] } } };
const run = (m: CompanionMachine, seconds: number, dt = 1 / 30, each?: (p: Play[]) => void) => { for (let t = 0; t < seconds; t += dt) { const p = m.step(dt); each?.(p); } };

describe('setBounds: the stage\'s bounds replace the card\'s', () => {
  it('on D3\'s own small box a leg cannot get home (hover only); on a wide stage the legs fit', () => {
    const m = make();
    expect(m.flightHoverOnly).toMatch(/narrower than half a fly leg/);
    m.setBounds(WIDE);
    expect(m.flightHoverOnly).toBeNull();
    expect(m.flightFrame!.bounds.x).toEqual([-4.5, 4.5]);
  });
  it('walks stay inside the new walk bounds', () => {
    const m = make(3);
    m.start();
    const narrow = { walk: { x: [-0.3, 0.3] as [number, number], z: [-0.1, 0.1] as [number, number] }, flight: null };
    m.setBounds(narrow);
    run(m, 600, 1 / 30, () => {
      const p = m.placement;
      if (!m.state.flying) { expect(p.x).toBeGreaterThanOrEqual(-0.3 - 0.2); expect(p.x).toBeLessThanOrEqual(0.3 + 0.2); }
    });
  });
  it('no flight room on the stage: no flight at all, with the reason', () => {
    const m = make();
    m.setBounds({ walk: WIDE.walk, flight: null });
    expect(m.flightUnavailable).toMatch(/stage/);
  });
});

describe('fly legs on a wide, shallow stage', () => {
  it('fly_forward plays, every leg ends inside the bounds, and it lands inside the landing area', () => {
    let totalFlew = 0;
    for (const seed of [1, 2, 3]) {
      const m = make(seed);
      m.setBounds(WIDE);
      m.start();
      let flew = 0, landed = 0, tookOff = 0;
      run(m, 1200, 1 / 30, (plays) => {
        for (const p of plays) { if (p.reason === 'takeoff') tookOff++; if (p.clip === 'fly_forward') flew++; if (p.reason === 'land') { landed++; expect(inArea(m.placement, WIDE.flight.landBounds)).toBe(true); } }
        const pos = m.placement;
        if (m.state.flying) { expect(Math.abs(pos.x)).toBeLessThanOrEqual(4.5 + 1e-6); expect(Math.abs(pos.z)).toBeLessThanOrEqual(0.25 + 1e-6); }
      });
      // Whether the life draws a flight in 20 minutes is the draw's luck; every flight it does draw flies legs and lands.
      if (tookOff) { expect(flew).toBeGreaterThan(0); expect(landed).toBeGreaterThan(0); }
      totalFlew += flew;
    }
    expect(totalFlew).toBeGreaterThan(0);
  });
});

describe('directed moves and the life switch', () => {
  it('life off: only the base loop plays (no draws, no posture moves) until something is directed', () => {
    const m = make();
    m.setLife(false);
    m.start();
    const clips = new Set<string>();
    run(m, 400, 1 / 30, (ps) => ps.forEach((p) => clips.add(p.clip)));
    expect([...clips]).toEqual([]);
    expect(m.state.mode).toBe('base');
  });
  it('a directed clip plays on the base loop\'s next seam, then it is home and idle again', () => {
    const m = make();
    m.setLife(false);
    m.start();
    m.direct({ kind: 'clip', clip: 'tail_flick' });
    const plays: Play[] = [];
    run(m, 20, 1 / 30, (ps) => plays.push(...ps));
    expect(plays.map((p) => p.clip)).toEqual(['tail_flick', 'stand_idle']);
    expect(plays[0]!.atSeam).toBe(true);
    expect(m.idle).toBe(true);
  });
  it('a directed posture routes there over the edge clips, and rests there until told otherwise', () => {
    const m = make();
    m.setLife(false);
    m.start();
    m.direct({ kind: 'posture', to: 'sleep' });
    const clips: string[] = [];
    run(m, 120, 1 / 30, (ps) => clips.push(...ps.map((p) => p.clip)));
    expect(clips.slice(0, 2)).toEqual(['stand_to_lie', 'lie_to_sleep']);
    expect(m.state.posture).toBe('sleep');
    m.direct({ kind: 'posture', to: 'stand' });
    run(m, 60);
    expect(m.state.posture).toBe('stand');
    expect(m.idle).toBe(true);
  });
  it('a directed walk to a point ends near it; a directed flight takes off and lands', () => {
    const m = make();
    m.setBounds(WIDE);
    m.setLife(false);
    m.start();
    m.direct({ kind: 'walkTo', x: 1.5, z: 0 });
    run(m, 30);
    expect(m.placement.x).toBeCloseTo(1.5, 0);
    expect(m.idle).toBe(true);
    m.direct({ kind: 'fly' });
    const reasons: string[] = [];
    run(m, 120, 1 / 30, (ps) => reasons.push(...ps.map((p) => p.reason)));
    expect(reasons).toContain('takeoff');
    expect(reasons).toContain('land');
  });
});

describe('the return scripts\' moves', () => {
  it('relocate puts it off stage, out of sight; a walk in from there comes back inside', () => {
    const m = make();
    m.setBounds(WIDE);
    m.setLife(false);
    m.start();
    m.relocate(6, 0);
    expect(m.placement.x).toBe(6);
    m.direct({ kind: 'walkTo', x: 4, z: 0 });
    run(m, 40);
    expect(m.placement.x).toBeLessThan(4.6);
  });
  it('fly-in: placed in the air off stage, it flies home and lands inside the landing area', () => {
    const m = make();
    m.setBounds(WIDE);
    m.setLife(false);
    m.start();
    m.flyIn(7, 0, 0.6);
    expect(m.state.flying).toBe(true);
    let landed = false;
    run(m, 120, 1 / 30, (ps) => { if (ps.some((p) => p.reason === 'land')) landed = true; });
    expect(landed).toBe(true);
    expect(inArea(m.placement, WIDE.flight.landBounds)).toBe(true);
  });
});

describe('a take-off starts only where the wings fit', () => {
  it('the walk may reach wider than the landing area; out there the life never takes off, inside it does', () => {
    const SPLIT = { walk: WIDE.walk, flight: { ...WIDE.flight, landBounds: { x: [-1, 1] as [number, number], z: [-0.25, 0.25] as [number, number] } } };
    let outside = 0, inside = 0;
    for (const seed of [1, 2, 3, 4]) {
      const m = make(seed);
      m.setBounds(SPLIT);
      m.start();
      const count = (plays: Play[]) => { for (const p of plays) if (p.reason === 'takeoff') { if (inArea(m.placement, SPLIT.flight.landBounds)) inside++; else outside++; } };
      m.relocate(3.5, 0); // on the ground, in the walk area, beyond where the wings fit
      run(m, 600, 1 / 30, count);
      if (!m.state.flying) m.relocate(0, 0); // back in the middle: there it may take off again
      run(m, 1200, 1 / 30, count);
    }
    console.log(`SPLIT: take-offs inside the area ${inside}, outside ${outside}`);
    expect(outside).toBe(0);
    expect(inside).toBeGreaterThan(0);
  });
});
