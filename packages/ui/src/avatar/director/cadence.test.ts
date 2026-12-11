// The director's cadence (part 2, slice E2), pure:
// - a companion just placed starts awake: its idle clock starts at its first tick, never "idle since forever" (round 1:
//   the first tick, before the harness's first presence, sent D3 to the nap spot to sleep, and the wake held the life);
// - a wake when it already stands asks for no stand (a no-op directive holds the life until the base loop's seam);
// - contract C4: `msUntilNextBehaviour()`, the time to its next scheduled transition (E3's governor wakes ahead of it);
// - a script keeps the small life on, and holds each posture step's posture for its hold (the ruling);
// - the energy scales a script's holds (`scriptHoldScale`).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { Director, type Action, type CompanionView } from './director.ts';
import { Conductor, type DirectorTarget } from './conductor.ts';
import { energyEntry, resolveDirector, validateDirector, type DirectorSpec } from './directorSpec.ts';
import { seededRandom } from '../companion/machine.ts';
import type { Directive } from '../companion/machine.ts';

const SPEC: DirectorSpec = resolveDirector({
  intents: {
    idle: { life: true }, look_around: { clip: 'look_around' }, stretch: { clip: 'stretch_yawn' }, settle: { posture: 'lie' },
    play: { walk: true }, sit: { posture: 'sit' }, lie: { posture: 'lie' }, sleep: { posture: 'sleep' }, wake: { posture: 'stand' },
  },
});
const TICK = SPEC.tickSeconds * 1000;
const view = (over: Partial<CompanionView> = {}): CompanionView => ({ idle: true, posture: 'stand', navigating: false, spots: ['nap', 'lookout', 'play', 'peek'], ledges: [], ...over });
function run(d: Director, from: number, ms: number, hour: number, v: CompanionView = view()) {
  const out: Array<Action & { at: number }> = [];
  for (let t = from; t < from + ms; t += TICK) for (const a of d.tick(t, hour, v)) out.push({ ...a, at: t });
  return out;
}
/** The daemon's day script between 11:00 and 18:00 (play for 15 s, then sit held for 45 s). */
const DAY_SCRIPT = { version: 1 as const, id: 'rules-20261026-1413', createdAt: '2026-10-26T14:13:00Z', source: 'rules' as const, steps: [{ atSeconds: 0, mood: 'playful' as const, intent: 'play' as const, holdSeconds: 15 }, { atSeconds: 15, intent: 'sit' as const, holdSeconds: 45 }] };
const card = JSON.parse(readFileSync(new URL('../../../../../packages/ui/src/avatar/companion/fixtures/legacy-d3/creature.json', import.meta.url), 'utf8'));

describe('a companion just placed starts awake', () => {
  it('no input yet: its first ticks neither settle nor sleep; it settles only after restAfterSeconds of its own life', () => {
    const d = new Director(SPEC, seededRandom(1));
    const early = run(d, 5_000, (SPEC.restAfterSeconds - 10) * 1000, 14);
    expect(early.filter((a) => (a.kind === 'life' && !a.on) || a.kind === 'spot' || (a.kind === 'posture' && a.to === 'sleep'))).toEqual([]);
    expect(d.phase).toBe('awake');
    run(d, 5_000 + (SPEC.restAfterSeconds - 10) * 1000, 30_000, 14);
    expect(d.phase).toBe('resting'); // nobody comes: it still settles, from its own first tick
  });

  it('input that comes later counts from then, as before', () => {
    const d = new Director(SPEC, seededRandom(1));
    run(d, 0, 10_000, 14);
    d.input(60_000);
    run(d, 10_000, 200_000, 14);
    expect(d.phase).toBe('awake'); // 210 s after placement, 150 s after the input
  });
});

describe('a wake when it already stands', () => {
  it('the life back on and no stand asked for (a no-op directive holds the life to the base seam)', () => {
    const d = new Director(SPEC, seededRandom(1));
    d.input(0);
    run(d, 0, (SPEC.restAfterSeconds + 10) * 1000, 14);
    expect(d.phase).toBe('resting');
    const t = (SPEC.restAfterSeconds + 20) * 1000;
    d.input(t);
    const wake = d.tick(t, 14, view({ posture: 'stand' }));
    expect(wake).toContainEqual({ kind: 'life', on: true });
    expect(wake.filter((a) => a.kind === 'posture')).toEqual([]);
    expect(d.phase).toBe('awake');
  });

  it('lying or asleep, it still gets up', () => {
    const d = new Director(SPEC, seededRandom(1));
    d.input(0);
    run(d, 0, (SPEC.restAfterSeconds + 10) * 1000, 14);
    const t = (SPEC.restAfterSeconds + 20) * 1000;
    d.input(t);
    expect(d.tick(t, 14, view({ posture: 'lie' }))).toContainEqual({ kind: 'posture', to: 'stand' });
  });
});

describe('contract C4: msUntilNextBehaviour', () => {
  it('null before its first tick; awake, the sooner of the settle and the next visit', () => {
    const d = new Director(SPEC, seededRandom(1));
    expect(d.msUntilNextBehaviour()).toBeNull();
    d.input(0);
    d.tick(0, 14, view());
    // Visits are 600-1500 s apart, the settle comes at 180 s.
    expect(d.msUntilNextBehaviour()).toBe(SPEC.restAfterSeconds * 1000);
    d.tick(10_000, 14, view());
    expect(d.msUntilNextBehaviour()).toBe(SPEC.restAfterSeconds * 1000 - 10_000);
  });

  it('a visit sooner than the settle (a lively cadence) is the next behaviour', () => {
    const d = new Director(SPEC, seededRandom(1));
    d.setVisitEvery([20, 20]);
    d.input(0);
    d.tick(0, 14, view());
    expect(d.msUntilNextBehaviour()).toBe(20_000);
  });

  it('a script: its next step, then its end', () => {
    const d = new Director(SPEC, seededRandom(1));
    d.input(0);
    d.script(DAY_SCRIPT, 1000);
    d.tick(1000, 14, view());
    expect(d.msUntilNextBehaviour()).toBe(15_000);
    d.tick(16_000, 14, view());
    expect(d.msUntilNextBehaviour()).toBe(45_000);
  });

  it('resting: the sleep; asleep with nothing scheduled: null', () => {
    const d = new Director(SPEC, seededRandom(1));
    d.input(0);
    run(d, 0, (SPEC.restAfterSeconds + 2) * 1000, 14);
    expect(d.phase).toBe('resting');
    const last = Math.floor((SPEC.restAfterSeconds + 2) * 1000 / TICK - 1e-9) * TICK;
    expect(d.msUntilNextBehaviour()).toBe(SPEC.sleepAfterSeconds * 1000 - last);
    run(d, last + TICK, SPEC.sleepAfterSeconds * 1000, 14);
    expect(d.phase).toBe('asleep');
    expect(d.msUntilNextBehaviour()).toBeNull();
  });

  it('the conductor answers on its own tick grid: the first tick at or after the due time', () => {
    const d = new Director(SPEC, seededRandom(1));
    d.setVisitEvery([5, 5]);
    const directed: Directive[] = [];
    const target: DirectorTarget = { idle: true, navigating: false, posture: 'stand', spots: ['play'], ledges: [], setLife: () => {}, direct: (x) => directed.push(x), goToSpot: () => null, place: () => false, turnTo: () => true, avoid: () => {} };
    const c = new Conductor(d, target, SPEC.tickSeconds);
    d.input(0);
    expect(c.msUntilNextBehaviour()).toBeNull();
    for (let t = 0; t < 2.05; t += 0.05) c.update(0.05, t * 1000, 14); // the first tick at 2 s draws the visit for 7 s
    const ms = c.msUntilNextBehaviour()!;
    // Due at 7 s; the ticks fall every 2 s from the first: the one at 8 s acts.
    expect(ms).toBeGreaterThan(5_000);
    expect(ms).toBeLessThanOrEqual(6_000);
  });
});

describe('a script keeps the small life', () => {
  const stretch = { version: 1 as const, id: 'stretch-1', createdAt: '2026-10-16T15:00:00Z', source: 'rules' as const, steps: [{ atSeconds: 0, mood: 'bright' as const, intent: 'stretch' as const, holdSeconds: 8 }, { atSeconds: 8, mood: 'calm' as const, intent: 'settle' as const, holdSeconds: 20 }] };

  it('the life stays on through the script; a posture step holds its posture for its hold, released at the end', () => {
    const d = new Director(SPEC, seededRandom(1));
    d.input(0);
    d.script(stretch, 1000);
    const a = run(d, 1000, 40_000, 15).filter((x) => x.kind !== 'avoid');
    expect(a.filter((x) => x.kind === 'life' && !x.on)).toEqual([]);
    expect(a.map((x) => x.kind)).toEqual(['life', 'clip', 'hold', 'posture', 'hold', 'life']);
    expect(a[0]).toMatchObject({ kind: 'life', on: true });
    expect(a[2]).toMatchObject({ kind: 'hold', posture: 'lie', seconds: 20 });
    expect(a[3]).toMatchObject({ kind: 'posture', to: 'lie' });
    expect(a[4]).toMatchObject({ kind: 'hold', posture: null });
    expect(a[4]!.at).toBeGreaterThanOrEqual(29_000);
  });

  it('a step with no hold of its own holds until the next step', () => {
    const d = new Director(SPEC, seededRandom(1));
    d.input(0);
    d.script({ ...stretch, id: 'sit-then-lie', steps: [{ atSeconds: 0, intent: 'sit' }, { atSeconds: 12, intent: 'lie', holdSeconds: 6 }] }, 0);
    const holds = run(d, 0, 30_000, 15).filter((x) => x.kind === 'hold');
    expect(holds.map((h) => h.kind === 'hold' && [h.posture, h.seconds])).toEqual([['sit', 12], ['lie', 6], [null, 0]]);
  });
});

describe('the energy scales a script\'s holds', () => {
  it('a hold scale shortens each hold and the script with it; the steps keep their times', () => {
    const d = new Director(SPEC, seededRandom(1));
    d.setHoldScale(0.25);
    d.input(0);
    d.script(DAY_SCRIPT, 0);
    const a = run(d, 0, 40_000, 14);
    const hold = a.find((x) => x.kind === 'hold' && x.posture === 'sit');
    expect(hold).toMatchObject({ seconds: 11.25, at: 16_000 }); // the step at 15 s acts on the tick at 16 s
    const end = a.find((x) => x.kind === 'hold' && x.posture === null)!;
    expect(end.at).toBeGreaterThanOrEqual(26_250);
    expect(end.at).toBeLessThan(30_000);
    expect(d.phase).toBe('awake');
  });

  it('the spec checks the field; an entry with only a hold scale applies no tempo', () => {
    expect(validateDirector({ energy: { hyper: { scriptHoldScale: 0 } } }).join()).toMatch(/scriptHoldScale/);
    expect(validateDirector({ energy: { hyper: { scriptHoldScale: 0.25 } } })).toEqual([]);
  });

  it('the shipped card: Lively halves the day script\'s 45 s sit, Hyper quarters it, Calm keeps it', () => {
    const spec = resolveDirector(card.behaviour.director);
    expect(energyEntry(spec, 'calm')?.scriptHoldScale ?? 1).toBe(1);
    expect(energyEntry(spec, 'lively')!.scriptHoldScale).toBe(0.5);
    expect(energyEntry(spec, 'hyper')!.scriptHoldScale).toBe(0.25);
  });
});
