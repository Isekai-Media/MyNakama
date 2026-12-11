// Turn clips in the fidget draw (stage card, step 0): a turn is drawn like any fidget, but never one that would take the
// companion more than 90 deg off its rest facing (it would show the viewer its back); the other turn brings it round.
import { describe, it, expect } from 'vitest';
import { readCompanion, type CompanionData } from '../behaviour.ts';
import { CompanionMachine, seededRandom } from '../machine.ts';
import { turnBetween } from '../tracks.ts';

const fades = { fidget: 0.3, return: 0.3, interrupt: 0.25, interruptReturn: 0.4 };
const card = {
  id: 'fixture', baseLoop: 'stand_idle',
  behaviour: {
    version: 1, rootBone: 'Root', gapSeconds: [1, 2], fades, interrupts: { follow: 'tail_flick' }, interruptQueue: 1,
    fidgets: [{ clip: 'left', weight: 3 }, { clip: 'right', weight: 3 }, { clip: 'tail_flick', weight: 1 }],
  },
  clips: [{ name: 'stand_idle', owns: [] }, { name: 'left', owns: [], turnDegrees: 90 }, { name: 'right', owns: [], turnDegrees: -90 }, { name: 'tail_flick', owns: [] }],
};
const HELD = new Map([['stand_idle', 4], ['left', 4], ['right', 4], ['tail_flick', 4]]);
const data = (): CompanionData => readCompanion(card).data!;

describe('turn clips in the draw', () => {
  for (const rest of [0, 0.4]) {
    it(`never turns more than 90 deg off the rest facing (rest ${rest} rad), and plays both turns`, () => {
      for (const seed of [1, 2, 3, 4, 5]) {
        const m = new CompanionMachine(data(), HELD, seededRandom(seed), { heading: rest });
        m.start();
        const played = new Set<string>();
        for (let i = 0; i < 6000; i++) {
          for (const p of m.step(1 / 20)) played.add(p.clip);
          const off = Math.abs(turnBetween(rest, m.placement.heading));
          expect(off).toBeLessThanOrEqual(Math.PI / 2 + 1e-6);
        }
        expect(played.has('left')).toBe(true);
        expect(played.has('right')).toBe(true);
      }
    });
  }

});
