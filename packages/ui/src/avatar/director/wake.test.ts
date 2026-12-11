// The wake after the studio's rest pick (the chain film, CH-F1). The chain plays the daemon's day script at its start,
// then the studio's picks hold the companion (and pause the director) for over two minutes: sit, lie, sleep, then the
// rest pick, which directs the stand and gives the life back. In the film, the director's first tick after that fired
// the script's steps that had come due while it was paused: the sit step replaced the rest pick's stand, so D3 went
// sleep → lie → sit and wandered sit ↔ lie for 65 s before it stood (141.7–205.4 s). A step whose window passed while
// the director was not ticking is skipped; a late step still inside its window acts, holding only what is left of it.
import { describe, it, expect } from 'vitest';
import { Director, type Action, type CompanionView } from './director.ts';
import { resolveDirector } from './directorSpec.ts';
import { seededRandom } from '../companion/machine.ts';

const SPEC = resolveDirector({
  intents: {
    idle: { life: true }, look_around: { clip: 'look_around' }, stretch: { clip: 'stretch_yawn' }, settle: { posture: 'lie' },
    play: { walk: true }, sit: { posture: 'sit' }, lie: { posture: 'lie' }, sleep: { posture: 'sleep' }, wake: { posture: 'stand' },
  },
});
const view = (over: Partial<CompanionView> = {}): CompanionView => ({ idle: true, posture: 'stand', navigating: false, spots: [], ledges: [], ...over });
const DAY_SCRIPT = { version: 1 as const, id: 'rules-20261027-1459', createdAt: '2026-10-27T14:59:00.000Z', source: 'rules' as const, steps: [{ atSeconds: 0, mood: 'playful' as const, intent: 'play' as const, holdSeconds: 15 }, { atSeconds: 15, intent: 'sit' as const, holdSeconds: 45 }] };
const acts = (a: Action[]) => a.filter((x) => x.kind === 'posture' || x.kind === 'clip' || x.kind === 'walk' || (x.kind === 'hold' && x.posture !== null));

describe('a script the director could not follow (paused by the studio)', () => {
  it('a step whose window passed while it was not ticking never acts; the script ends, the life back', () => {
    const d = new Director(SPEC, seededRandom(1));
    d.setHoldScale(0.5);
    expect(d.script(DAY_SCRIPT, 0)).toEqual([]);
    expect(acts(d.tick(0, 14, view())).map((x) => x.kind)).toContain('walk'); // the play step, on time
    // Paused for 140 s (the sit step's window, 15 + 22.5 s, long gone): nothing of the script acts on the resume.
    const resumed = d.tick(140_000, 14, view({ posture: 'sleep' }));
    expect(acts(resumed)).toEqual([]);
    expect(resumed).toContainEqual({ kind: 'hold', posture: null, seconds: 0 });
    expect(resumed).toContainEqual({ kind: 'life', on: true });
    expect(d.phase).toBe('awake');
  });

  it('a step acted late but inside its window still acts, holding only what is left of it', () => {
    const d = new Director(SPEC, seededRandom(1));
    expect(d.script(DAY_SCRIPT, 0)).toEqual([]);
    d.tick(0, 14, view());
    const late = d.tick(20_000, 14, view()); // the sit step at 15 s, its hold 45 s: 40 s of it left
    expect(late).toContainEqual({ kind: 'posture', to: 'sit' });
    expect(late).toContainEqual({ kind: 'hold', posture: 'sit', seconds: 40 });
  });

  it('on its tick (late by less than a tick) a step holds its whole hold, as before', () => {
    const d = new Director(SPEC, seededRandom(1));
    expect(d.script(DAY_SCRIPT, 0)).toEqual([]);
    d.tick(0, 14, view());
    expect(d.tick(16_000, 14, view())).toContainEqual({ kind: 'hold', posture: 'sit', seconds: 45 });
  });
});
