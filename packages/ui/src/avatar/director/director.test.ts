// The director, pure: free signals (input, the clock, the world) to a mood and a daily rhythm, the
// choreographer's scripts played as intents, the world's spots visited, all on a slow tick.
import { describe, it, expect } from 'vitest';
import { Director, type Action, type CompanionView } from './director.ts';
import { resolveDirector, validateDirector, type DirectorSpec } from './directorSpec.ts';
import { seededRandom } from '../companion/machine.ts';

const SPEC: DirectorSpec = resolveDirector({
  intents: {
    idle: { life: true }, look_around: { clip: 'look_around' }, stretch: { clip: 'stretch_yawn' }, settle: { posture: 'lie' },
    play: { walk: true }, sit: { posture: 'sit' }, lie: { posture: 'lie' }, sleep: { posture: 'sleep' }, wake: { posture: 'stand' },
  },
});
const MIN = 60_000, HOUR = 60 * MIN;
const view = (over: Partial<CompanionView> = {}): CompanionView => ({ idle: true, posture: 'stand', navigating: false, spots: ['nap', 'lookout', 'play', 'peek'], ledges: [], ...over });
/** Tick a director every tickSeconds from `from` for `ms`, at a fixed hour, collecting the actions. */
function run(d: Director, from: number, ms: number, hour: number, v: CompanionView = view()) {
  const out: Array<Action & { at: number }> = [];
  for (let t = from; t < from + ms; t += SPEC.tickSeconds * 1000) for (const a of d.tick(t, hour, v)) out.push({ ...a, at: t });
  return out;
}

describe('the director spec', () => {
  it('fills the defaults and checks a species block', () => {
    expect(SPEC.tickSeconds).toBeGreaterThan(0);
    expect(validateDirector({ restAfterSeconds: -1 }).join()).toMatch(/restAfterSeconds/);
    expect(validateDirector({ rhythm: [{ fromHour: 30, mood: 'calm' }] }).join()).toMatch(/rhythm/);
    expect(validateDirector({ intents: { dance: { clip: 'x' } } }).join()).toMatch(/intents.dance/);
    expect(validateDirector({ intents: { sleep: {} } }).join()).toMatch(/intents.sleep/);
  });
});

describe('free signals to a rhythm', () => {
  it('the mood follows the clock through the day', () => {
    const d = new Director(SPEC, seededRandom(1));
    const moods = [3, 7, 12, 15, 19, 23].map((h) => { d.tick(0, h, view()); return d.mood; });
    expect(moods).toEqual(['sleepy', 'bright', 'calm', 'playful', 'calm', 'sleepy']);
  });

  it('awake while input is live; nothing for a while: it settles; nothing for long: it naps at its spot and sleeps; input wakes it', () => {
    const d = new Director(SPEC, seededRandom(1));
    d.input(0);
    const a = run(d, 0, 2 * MIN, 14);
    expect(a.filter((x) => x.kind === 'life' && !x.on)).toHaveLength(0);
    expect(d.phase).toBe('awake');
    const rest = run(d, 2 * MIN, SPEC.restAfterSeconds * 1000, 14);
    expect(rest).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'life', on: false }), expect.objectContaining({ kind: 'posture', to: 'lie' })]));
    expect(d.phase).toBe('resting');
    const sleep = run(d, 2 * MIN + SPEC.restAfterSeconds * 1000, SPEC.sleepAfterSeconds * 1000, 14);
    const kinds = sleep.map((x) => (x.kind === 'spot' ? `spot:${x.spot}` : x.kind === 'posture' ? `posture:${x.to}` : x.kind));
    expect(kinds).toEqual(expect.arrayContaining(['spot:nap', 'posture:sleep']));
    expect(kinds.indexOf('spot:nap')).toBeLessThan(kinds.indexOf('posture:sleep'));
    expect(d.phase).toBe('asleep');
    const t = 2 * MIN + (SPEC.restAfterSeconds + SPEC.sleepAfterSeconds) * 1000 + MIN;
    d.input(t);
    const wake = d.tick(t + 1, 14, view({ posture: 'sleep' }));
    expect(wake).toEqual(expect.arrayContaining([{ kind: 'posture', to: 'stand' }, { kind: 'life', on: true }]));
    expect(d.phase).toBe('awake');
  });

  it('awake, the life is kept from drifting into sleep; resting, it may again', () => {
    const d = new Director(SPEC, seededRandom(1));
    d.input(0);
    expect(d.tick(0, 14, view())).toEqual([{ kind: 'avoid', posture: 'sleep' }]);
    expect(d.tick(2000, 14, view())).toEqual([]); // said once
    const rest = run(d, 4000, SPEC.restAfterSeconds * 1000, 14);
    expect(rest).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'avoid', posture: null })]));
  });

  it('at a sleepy hour it sleeps sooner', () => {
    const quietFor = (hour: number) => {
      const d = new Director(SPEC, seededRandom(1));
      d.input(0);
      for (let t = 0; t < 4 * HOUR; t += SPEC.tickSeconds * 1000) { d.tick(t, hour, view()); if (d.phase === 'asleep') return t; }
      return Infinity;
    };
    expect(quietFor(23)).toBeLessThan(quietFor(14));
  });
});

describe('scripts', () => {
  const stretch = { version: 1 as const, id: 'stretch-1', createdAt: '2026-10-16T15:00:00Z', source: 'rules' as const, steps: [{ atSeconds: 0, mood: 'bright' as const, intent: 'stretch' as const, holdSeconds: 8 }, { atSeconds: 8, mood: 'calm' as const, intent: 'settle' as const, holdSeconds: 20 }] };
  // The small life stays on through a script and a posture step holds its posture (E2: cadence.test.ts).
  it('a script plays its intents at their times, the life on throughout, its posture held, and released after', () => {
    const d = new Director(SPEC, seededRandom(1));
    d.input(0);
    expect(d.script(stretch, 1000)).toEqual([]);
    const a = run(d, 1000, 40_000, 15).filter((x) => x.kind !== 'avoid' && x.kind !== 'hold');
    expect(a.map((x) => x.kind)).toEqual(['life', 'clip', 'posture', 'life']);
    expect(a[0]).toMatchObject({ kind: 'life', on: true });
    expect(a[1]).toMatchObject({ kind: 'clip', clip: 'stretch_yawn', at: 1000 });
    expect(a[2]).toMatchObject({ kind: 'posture', to: 'lie' });
    expect(a[2]!.at).toBeGreaterThanOrEqual(9000);
    expect(a.at(-1)).toMatchObject({ kind: 'life', on: true });
    expect(d.mood).toBe('playful'); // the script's mood held only while it played
  });
  it('a bad script is refused with its reasons and plays nothing', () => {
    const d = new Director(SPEC, seededRandom(1));
    expect(d.script({ ...stretch, steps: [] } as never, 0).join()).toMatch(/steps/);
    expect(run(d, 0, 20_000, 15).filter((x) => x.kind === 'clip')).toEqual([]);
  });
});

describe('the world', () => {
  it('the first snow: one look around, never again', () => {
    const d = new Director(SPEC, seededRandom(1));
    d.input(0);
    d.world('grass');
    d.world('snow');
    expect(run(d, 0, 10_000, 14)).toEqual(expect.arrayContaining([{ kind: 'clip', clip: 'look_around', at: expect.any(Number) }]));
    d.world('grass'); d.world('snow');
    expect(run(d, 10_000, 10_000, 14).filter((x) => x.kind === 'clip')).toEqual([]);
  });
  it('at dawn it goes to the lookout and faces the morning light (from -X), once a day', () => {
    const d = new Director(SPEC, seededRandom(1));
    d.input(0);
    const a = run(d, 0, 30_000, 7);
    const dawn = a.filter((x) => x.kind === 'spot' && x.spot === 'lookout');
    expect(dawn).toHaveLength(1);
    expect(dawn[0]).toMatchObject({ facing: -Math.PI / 2 });
    d.input(30_000);
    expect(run(d, 30_000, 30_000, 7.2).filter((x) => x.kind === 'spot' && x.spot === 'lookout' && 'facing' in x && x.facing !== undefined)).toHaveLength(0);
  });
  it('while awake it visits a spot by its mood (playful: play), now and then', () => {
    const d = new Director(SPEC, seededRandom(1));
    const visits: string[] = [];
    for (let t = 0; t < 2 * HOUR; t += SPEC.tickSeconds * 1000) {
      d.input(t);
      for (const a of d.tick(t, 15, view())) if (a.kind === 'spot') visits.push(a.spot);
    }
    expect(visits.length).toBeGreaterThan(1);
    expect(visits.every((s) => s === 'play')).toBe(true);
  });
  it('no spots in the world (the desktop): no visits, a walk instead for play', () => {
    const d = new Director(SPEC, seededRandom(1));
    const kinds = new Set<string>();
    for (let t = 0; t < 2 * HOUR; t += SPEC.tickSeconds * 1000) { d.input(t); for (const a of d.tick(t, 15, view({ spots: [] }))) kinds.add(a.kind); }
    expect(kinds.has('spot')).toBe(false);
  });
});

describe('ledges', () => {
  const LEDGES = resolveDirector({ ...SPEC, ledges: { edge_sit: 1, perch: 1, settle: 2 }, lookoutPerch: true });
  /** Settle once (input, then quiet past the rest time) and return what it did. */
  const settleOnce = (seed: number, ledges: string[]) => {
    const d = new Director(LEDGES, seededRandom(seed));
    d.input(0);
    const out: Action[] = [];
    for (let t = 0; t < (LEDGES.restAfterSeconds + 10) * 1000; t += LEDGES.tickSeconds * 1000) out.push(...d.tick(t, 15, view({ spots: [], ledges })));
    return out.find((a) => a.kind === 'place' || (a.kind === 'posture' && a.to === 'lie'));
  };
  it('settling near a ledge: sometimes a ledge posture it offers (by weight), else the usual settle; never one it does not offer', () => {
    const picks = Array.from({ length: 200 }, (_, i) => settleOnce(i, ['edge_sit']));
    const placed = picks.filter((a) => a?.kind === 'place');
    expect(placed.length).toBeGreaterThan(40);
    expect(placed.length).toBeLessThan(110); // 1 : 2 against the settle
    expect(placed.every((a) => a!.kind === 'place' && a!.posture === 'edge_sit' && a!.fallback === 'lie')).toBe(true);
    expect(picks.filter((a) => a?.kind === 'posture').length).toBe(200 - placed.length);
  });
  it('no ledge where it is: always the usual settle', () => {
    expect(Array.from({ length: 50 }, (_, i) => settleOnce(i, [])).every((a) => a?.kind === 'posture')).toBe(true);
  });
  it('at dawn the lookout is a perch facing the morning light, when the data says so', () => {
    const d = new Director(LEDGES, seededRandom(1));
    d.input(0);
    const dawn = run(d, 0, 30_000, 7).find((x) => x.kind === 'spot');
    expect(dawn).toMatchObject({ spot: 'lookout', facing: -Math.PI / 2, settle: 'perch' });
  });
  it('the spec checks its ledge weights', () => {
    expect(validateDirector({ ledges: { edge_sit: -1 } }).join()).toMatch(/ledges/);
    expect(validateDirector({ lookoutPerch: 'yes' }).join()).toMatch(/lookoutPerch/);
  });
});

describe('the foreground (presence)', () => {
  const CALM = resolveDirector({ ...SPEC, calmForeground: ['game', 'video'] });
  const moves = (kind: string | null) => {
    const d = new Director(CALM, seededRandom(2));
    d.foreground(kind);
    let n = 0;
    for (let t = 0; t < 2 * HOUR; t += CALM.tickSeconds * 1000) { d.input(t); for (const a of d.tick(t, 15, view())) if (a.kind === 'spot' || a.kind === 'walk') n++; }
    return n;
  };
  it('a calm foreground (a game, a video) holds its visits and walks; another kind does not', () => {
    expect(moves('game')).toBe(0);
    expect(moves('video')).toBe(0);
    expect(moves('editor')).toBeGreaterThan(1);
    expect(moves(null)).toBeGreaterThan(1);
  });
  it('the spec checks its calm kinds', () => {
    expect(validateDirector({ calmForeground: 'game' }).join()).toMatch(/calmForeground/);
  });
});

describe('the ball', () => {
  const plays = (hour: number, ball: boolean, input = true) => {
    const d = new Director(SPEC, seededRandom(5));
    let n = 0;
    for (let t = 0; t < 2 * HOUR; t += SPEC.tickSeconds * 1000) { if (input) d.input(t); for (const a of d.tick(t, hour, view({ ball }))) if (a.kind === 'ball') n++; }
    return n;
  };
  it('playful with a ball near: some visits are a push; not playful, no ball, or no one there: never', () => {
    expect(plays(15, true)).toBeGreaterThan(0);
    expect(plays(15, false)).toBe(0);
    expect(plays(12, true)).toBe(0); // calm
    expect(plays(15, true, false)).toBe(0); // nobody there: it rests and sleeps
  });
});

