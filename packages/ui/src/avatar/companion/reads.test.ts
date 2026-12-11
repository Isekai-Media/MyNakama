// A fidget that reads from the heading (phase D, item 12; L-F5): `reads: 'front' | 'side' | 'any'` per fidget
// in `behaviour.fidgets`. The draw scales a fidget's weight down while the heading hides it (a tail flick seen head-on,
// a head tilt seen from behind), so the life picks what the camera can see. Absent: 'any', as before.
import { describe, it, expect } from 'vitest';
import { validateBehaviour } from './behaviour.ts';
import { CompanionMachine, seededRandom, type Play } from './machine.ts';
import { FLYER_HELD, flyerCard, flyerData } from './testkit/flyer.ts';

const FPS = 30;
const HELD = new Map([...FLYER_HELD, ['stretch_yawn', 4]]);
const fidgetsOnly = (c: typeof flyerCard) => {
  // A third that reads from anywhere: with two, "never the same twice" alternates them whatever their weights.
  c.behaviour.fidgets = [{ clip: 'curious_tilt', weight: 1, reads: 'front' }, { clip: 'look_around', weight: 1, reads: 'side' }, { clip: 'stretch_yawn', weight: 1 }] as typeof c.behaviour.fidgets;
  delete (c.behaviour as { walk?: unknown }).walk;
  delete (c.behaviour as { flight?: unknown }).flight;
};

function draws(heading: number, seed: number) {
  const m = new CompanionMachine(flyerData(fidgetsOnly), HELD, seededRandom(seed), { lift: null });
  m.start();
  m.face(heading);
  const plays: Play[] = [];
  for (let i = 0; i < 1800 * FPS; i++) plays.push(...m.step(1 / FPS));
  const n = (clip: string) => plays.filter((p) => p.reason === 'fidget' && p.clip === clip).length;
  return { front: n('curious_tilt'), side: n('look_around') };
}

describe('fidgets by heading (item 12)', () => {
  it('validates reads: front, side or any; anything else is refused', () => {
    const ok = structuredClone(flyerCard.behaviour) as Record<string, unknown>;
    ok.fidgets = [{ clip: 'tail_flick', weight: 1, reads: 'side' }, { clip: 'curious_tilt', weight: 1, reads: 'any' }];
    expect(validateBehaviour(ok)).toEqual([]);
    const bad = structuredClone(ok);
    bad.fidgets = [{ clip: 'tail_flick', weight: 1, reads: 'back' }];
    expect(validateBehaviour(bad).join()).toMatch(/fidgets\[0\].*reads/);
  });

  it('facing the camera, the front fidget is drawn far more than the side one; in profile, the other way round', () => {
    const head = draws(0, 1), profile = draws(Math.PI / 2, 1);
    console.log(`READS facing the camera: front ${head.front}, side ${head.side}; in profile: front ${profile.front}, side ${profile.side}`);
    expect(head.front).toBeGreaterThan(3 * head.side);
    expect(profile.side).toBeGreaterThan(3 * profile.front);
    expect(head.side + profile.front).toBeGreaterThan(0); // scaled down, never removed: a hidden fidget still plays now and then
  });
});
