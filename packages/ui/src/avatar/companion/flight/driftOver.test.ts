// N10 / CH-F3 (round 4): drifts refused by savanna's 0.28 m rock steps while hovering, never drawn again. The cause,
// measured: at the take-off's lift D3's hover pose hangs its lowest point (paws, tail) at 0.39 u, and the steps top out
// at 0.393 u, so a drift at the lift's height brushes their tops by 3 mm. A drift blocked by a solid below it now climbs
// over it (within the flight's height bounds) before it drifts, and a refused drift draws again (another distance,
// another side) instead of giving up. A fixture flier with a hover only (it drifts), a low box across the lane.
import { describe, it, expect } from 'vitest';
import { CompanionMachine, seededRandom, type LegNote } from '../machine.ts';
import { FLYER_HELD, FLYER_LIFT, flyerData } from '../testkit/flyer.ts';
import { SolidField, type SolidBodies } from '../solids.ts';
import type { ManifestObstacle } from '../../contracts/obstacle.ts';

const FPS = 30;
const BODIES: SolidBodies = { ground: { r: 0.12, yMin: 0, yMax: 0.3 }, air: { r: 0.18, yMin: 0.4, yMax: 0.85 }, takeOffRadius: 0.2 };
/** Its top 0.02 u above the hover pose's lowest point at the lift: a drift at the lift's height brushes it. */
const STEP: ManifestObstacle = { id: 'step', kind: 'box', center: [0.25, 0.21, 0], size: [0.4, 0.42, 0.6] };
const hoverOnly = () => flyerData((c) => {
  delete (c.behaviour.flight.clips as { fly?: string }).fly; // hover only: its flights drift
  delete (c.behaviour as { walk?: unknown }).walk;
  c.behaviour.fidgets = [{ clip: 'curious_tilt', weight: 1 }];
});

describe('a drift over a low solid climbs over it (N10)', () => {
  it('over 20 minutes on three seeds: drifts cross the step, at a height that clears it, never inside it', () => {
    for (const seed of [1, 2, 3]) {
      const f = new SolidField({ solids: [STEP], eye: null }, BODIES);
      const m = new CompanionMachine(hoverOnly(), FLYER_HELD, seededRandom(seed), { lift: FLYER_LIFT });
      m.relocate(-0.4, 0);
      m.setSolids(f);
      m.start();
      let crossed = 0, inside = 0, wasX = m.placement.x;
      const legs: LegNote[] = [];
      for (let i = 0; i < 1200 * FPS; i++) {
        m.step(1 / FPS);
        legs.push(...m.takeLegs());
        const p = m.placement, s = m.state;
        if (s.mode === 'hover' && f.hovering(p.x, p.z, p.y)) inside++;
        if (s.flying && (wasX < 0.05) !== (p.x < 0.05) && p.x > -0.05 && p.x < 0.55) crossed++;
        wasX = p.x;
      }
      expect(inside, `seed ${seed}`).toBe(0);
      expect(crossed, `seed ${seed}: drifts over the step`).toBeGreaterThan(0);
    }
  });
});
