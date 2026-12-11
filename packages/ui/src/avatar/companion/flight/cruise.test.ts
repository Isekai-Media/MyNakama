// Round 7, step (a): the cruise guard. A `cruise` directive takes off and flies ONE leg across the stage that plays the
// edge clips whole (hover_to_fly, the cruise, fly_to_hover), even on a stage whose own legs crossfade them, drifting to
// the leg's start first when it cannot start where it hovers; then it comes down. Where no such leg fits it says why
// and flies as it would. The pure core on the fixture flyer.
import { describe, it, expect } from 'vitest';
import { FLYER_HELD, FLYER_LIFT, flyerData } from '../testkit/flyer.ts';
import { CompanionMachine, seededRandom, type Play, type StageBounds } from '../machine.ts';

const FPS = 30;
/** Edge clips 2 s each: an edged one-cycle leg is 1.5 u (0.6 u/s), half of it 0.75 u. */
const HELD = new Map([...FLYER_HELD, ['hover_to_fly', 2], ['fly_to_hover', 2]]);
const withEdges = () => flyerData((c) => { Object.assign(c.behaviour.flight.clips, { hoverToFly: 'hover_to_fly', flyToHover: 'fly_to_hover' }); });
/** A landing area of +-0.6 u (narrower than half the edged leg: the stage's own legs crossfade), 1.2 x 1.2 u: its diagonal holds one. */
const ROOMY: StageBounds = { walk: { x: [-0.6, 0.6], z: [-0.6, 0.6] }, flight: { bounds: { x: [-1, 1], y: [0.3, 1.0], z: [-0.6, 0.6] }, landBounds: { x: [-0.6, 0.6], z: [-0.6, 0.6] } } };
/** The same, shallow: no edged leg fits anywhere. */
const SHALLOW: StageBounds = { walk: { x: [-0.6, 0.6], z: [-0.1, 0.1] }, flight: { bounds: { x: [-1, 1], y: [0.3, 1.0], z: [-0.1, 0.1] }, landBounds: { x: [-0.6, 0.6], z: [-0.1, 0.1] } } };

function machine(bounds: StageBounds, seed = 1) {
  const m = new CompanionMachine(withEdges(), HELD, seededRandom(seed), { lift: FLYER_LIFT });
  m.setLife(false);
  m.start();
  m.setBounds(bounds);
  return m;
}
function run(m: CompanionMachine, seconds: number) {
  const plays: Play[] = [];
  for (let i = 0; i < seconds * FPS; i++) plays.push(...m.step(1 / FPS));
  return plays;
}

describe('round 7, step (a): a cruise across plays the edge clips whole', () => {
  it('on a stage whose own legs crossfade, the cruise drifts to its start, flies hover_to_fly → the cruise → fly_to_hover, and lands in the landing area (seeds 1..3)', () => {
    for (const seed of [1, 2, 3]) {
      const m = machine(ROOMY, seed);
      expect(m.flightSummary, 'the stage\'s own legs crossfade').toMatch(/crossfades instead/);
      m.direct({ kind: 'cruise' });
      const clips = run(m, 60).map((p) => p.clip);
      const at = (c: string) => clips.indexOf(c);
      expect(at('stand_to_hover'), `seed ${seed}: ${clips.join(', ')}`).toBeGreaterThanOrEqual(0);
      expect(at('hover_to_fly'), `seed ${seed}: ${clips.join(', ')}`).toBeGreaterThan(at('stand_to_hover'));
      expect(at('fly_forward'), `seed ${seed}`).toBeGreaterThan(at('hover_to_fly'));
      expect(at('fly_to_hover'), `seed ${seed}`).toBeGreaterThan(at('fly_forward'));
      expect(clips.lastIndexOf('hover_to_stand'), `seed ${seed}`).toBeGreaterThan(at('fly_to_hover'));
      const p = m.placement;
      expect(Math.abs(p.x) <= 0.6 + 1e-6 && Math.abs(p.z) <= 0.6 + 1e-6, `seed ${seed}: landed at ${p.x.toFixed(2)}, ${p.z.toFixed(2)}`).toBe(true);
      expect(m.takeSolidNotes().join('\n')).toMatch(/flight: cruises across: 1 cruise cycle\(s\) with 'hover_to_fly' and 'fly_to_hover' whole, then down/);
    }
  });
  it('where no edged leg fits, it says why and flies as it would (a flight, never a silence)', () => {
    const m = machine(SHALLOW);
    m.direct({ kind: 'cruise' });
    const clips = run(m, 60).map((p) => p.clip);
    expect(clips).toContain('stand_to_hover');
    expect(clips).not.toContain('hover_to_fly');
    expect(m.takeSolidNotes().join('\n')).toMatch(/flight: cruise: no leg with 'hover_to_fly' and 'fly_to_hover' whole \(1\.500 u at least\) fits/);
  });
});

// Heading-aware bodies (2026-10-28), measured on savanna: the diagonal that holds the edged leg is clear at 0.75 u and
// above, yet the search took each start at the lowest height it could reach there (0, beside the spawn) and swept the leg
// from it through the rock steps. Every height a start can be reached at is tried, reached as the machine flies there:
// a climb in place, then level.
describe('a cruise across from a raised start', () => {
  it('a low wall across every leg: the cruise climbs in place to clear it, then plays the edges whole (seeds 1..3)', async () => {
    const { SolidField } = await import('../solids.ts');
    // The wall: x 0.3..0.5 the full depth, 0.6 u tall. The air body (bottom 0.4 above the lift) clears it from 0.25 up.
    const wall = { id: 'wall', kind: 'box' as const, center: [0.4, 0.3, 0] as [number, number, number], size: [0.2, 0.6, 2] as [number, number, number] };
    for (const seed of [1, 2, 3]) {
      const m = machine(ROOMY, seed);
      m.setSolids(new SolidField({ solids: [wall], eye: null }, { ground: { r: 0.12, yMin: 0, yMax: 0.3 }, air: { r: 0.18, yMin: 0.4, yMax: 0.85 }, takeOffRadius: 0.2 }));
      m.direct({ kind: 'cruise' });
      const clips = run(m, 60).map((p) => p.clip);
      const notes = m.takeSolidNotes().join('\n');
      expect(notes, `seed ${seed}: ${clips.join(', ')}`).toMatch(/flight: cruises across: \d+ cruise cycle\(s\) with 'hover_to_fly' and 'fly_to_hover' whole/);
      const k = clips.indexOf('hover_to_fly');
      expect(clips.slice(k, k + 3), `seed ${seed}`).toEqual(['hover_to_fly', 'fly_forward', 'fly_to_hover']);
    }
  });
});
