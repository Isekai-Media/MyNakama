// The flight degrade (the ruling §1), in the state machine: where the stage has room to hover but not for a fly leg
// (hover only: D3 at 240 px on 1080p), a flight of the life is a glide: take off, drift a short way in the hover clip
// inside the landing area, land there; never only up and down on the spot.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { readCompanion, type CompanionData } from '../behaviour.ts';
import { CompanionMachine, seededRandom, type Play } from '../machine.ts';
import { inArea } from './flight.ts';

const card = JSON.parse(readFileSync(new URL('../../../../../../packages/ui/src/avatar/companion/fixtures/legacy-d3/creature.json', import.meta.url), 'utf8'));
const D3: CompanionData = readCompanion(card).data!;
const HELD = new Map<string, number>(Object.entries({
  stand_idle: 8, curious_tilt: 4, look_around: 8, stretch_yawn: 4, sit_idle: 8, lie_idle: 8, stand_to_sit: 5.5, stand_to_lie: 6.4,
  tail_flick: 4, walk_forward: 0.667, wing_settle: 4, sit_to_lie: 4, lie_to_sit: 4, sit_to_stand: 4, lie_to_sleep: 8, sleep: 12,
  sleep_to_lie: 4, lie_to_stand: 4, react_chirp: 4, react_attention: 4, hover: 4, stand_to_hover: 2, hover_to_stand: 4,
  hover_to_fly: 3, fly_to_hover: 3, fly_forward: 4,
}));
/** D3 at 240 px on 1080p, measured: room for a crossfaded leg (E1), not for one with the edge clips. */
const AT_1080 = { walk: { x: [-2.1, 2.1] as [number, number], z: [-0.25, 0.25] as [number, number] }, flight: { bounds: { x: [-2.0, 2.0] as [number, number], y: [0.3, 0.75] as [number, number], z: [-0.25, 0.25] as [number, number] }, landBounds: { x: [-1.5, 1.5] as [number, number], z: [-0.25, 0.25] as [number, number] } } };
/** A stage with hover room and a landing area too narrow even for a crossfaded leg: hover only. */
const HOVER_ONLY = { walk: { x: [-1.0, 1.0] as [number, number], z: [-0.25, 0.25] as [number, number] }, flight: { bounds: { x: [-2.0, 2.0] as [number, number], y: [0.3, 0.75] as [number, number], z: [-0.25, 0.25] as [number, number] }, landBounds: { x: [-1.0, 1.0] as [number, number], z: [-0.25, 0.25] as [number, number] } } };

describe('D3 at 240 px on 1080p (E1)', () => {
  it('flies real legs, crossfaded: the edge clips would not fit, the cruise cycle does', () => {
    const m = new CompanionMachine(D3, HELD, seededRandom(1), { lift: 0.52 });
    m.setBounds(AT_1080);
    expect(m.flightHoverOnly).toBeNull();
    expect(m.flightSummary).toMatch(/^legs of .*crossfades: a leg with 'hover_to_fly' and 'fly_to_hover' would not fit/);
  });
});

describe('the glide (hover only)', () => {
  it('a flight of the life drifts to another place in the landing area and lands there', () => {
    let glides = 0, flights = 0, landed = 0;
    for (const seed of [1, 2, 3, 4]) {
      const m = new CompanionMachine(D3, HELD, seededRandom(seed), { lift: 0.52 });
      m.setBounds(HOVER_ONLY);
      expect(m.flightHoverOnly).not.toBeNull();
      m.start();
      let from: number | null = null;
      for (let t = 0; t < 1800; t += 1 / 30) {
        for (const p of m.step(1 / 30) as Play[]) {
          if (p.reason === 'takeoff') { from = m.placement.x; flights++; }
          if (p.reason === 'land' && from !== null) {
            expect(inArea(m.placement, HOVER_ONLY.flight.landBounds)).toBe(true);
            landed++;
            if (Math.abs(m.placement.x - from) > 0.2) glides++;
            from = null;
          }
        }
      }
    }
    console.log(`GLIDES: ${glides} of ${flights} flights moved across (hover only)`);
    expect(flights).toBeGreaterThan(2);
    expect(landed).toBeGreaterThanOrEqual(flights - 4); // a flight still up when a seed's run ends is not counted
    expect(glides).toBe(landed);
  });
});
