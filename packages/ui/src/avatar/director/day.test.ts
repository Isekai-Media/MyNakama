// The V1 ground scenario as the director's first script (the engine half of the V1 ground test scenario card): over a
// long simulated day on D3's real state machine, the director's rhythm and the companion's life give sleep → wake →
// stand → walk with turns → fidgets → settle → sleep, chosen, not hand-sequenced. No episode repeats back to back, the
// rhythm follows the clock, and input always wakes it.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { readCompanion } from '../companion/behaviour.ts';
import { CompanionMachine, seededRandom } from '../companion/machine.ts';
import { Conductor, type DirectorTarget } from './conductor.ts';
import { Director } from './director.ts';
import { resolveDirector } from './directorSpec.ts';

const card = JSON.parse(readFileSync(new URL('../../../../../packages/ui/src/avatar/companion/fixtures/legacy-d3/creature.json', import.meta.url), 'utf8'));
const D3 = readCompanion(card).data!;
const HELD = new Map<string, number>(Object.entries({
  stand_idle: 8, curious_tilt: 4, look_around: 8, stretch_yawn: 4, sit_idle: 8, lie_idle: 8, sit_down: 5.5, lie_down_folded: 6.4,
  tail_flick: 4, walk_forward: 0.667, wing_settle: 4, sit_to_lie: 4, lie_to_sit: 4, sit_up: 4, lie_to_sleep: 8, sleep: 12,
  sleep_to_lie: 4, lie_to_stand: 4, turn_in_place_left_90: 4, turn_in_place_right_90: 4, react_chirp: 4, react_attention: 4,
  // the animation package's renames (sit_down → stand_to_sit, lie_down_folded → stand_to_lie, sit_up → sit_to_stand): both held.
  stand_to_sit: 5.5, stand_to_lie: 6.4, sit_to_stand: 4,
}));
/** Clips that settle it into lying, under the old and the new names. */
const INTO_LIE = new Set(['lie_down_folded', 'stand_to_lie', 'sit_to_lie']);
const WIDE = { walk: { x: [-3, 3] as [number, number], z: [-0.25, 0.25] as [number, number] }, flight: null };
const FIDGETS = new Set(['tail_flick', 'curious_tilt', 'look_around', 'wing_settle', 'stretch_yawn', 'turn_in_place_left_90', 'turn_in_place_right_90']);

/** The machine as the director's target (no world here: no spots, so no navigation). */
function target(m: CompanionMachine): DirectorTarget {
  return {
    get idle() { return m.idle; }, get navigating() { return false; }, get posture() { return m.state.posture; }, spots: [], ledges: [], place: () => false,
    setLife: (on) => m.setLife(on), direct: (d) => m.direct(d), goToSpot: () => null, turnTo: (h) => m.turnTo(h), avoid: (p) => m.avoidPosture(p),
  };
}

/** Someone at a desk: active in the morning, after lunch and in the evening, away otherwise. */
const ACTIVE: Array<[number, number]> = [[9, 12.5], [13.5, 18], [20, 22.5]];
const activeAt = (h: number) => ACTIVE.some(([a, b]) => h >= a && h < b);

describe('a simulated day with the director', () => {
  it('the V1 scenario emerges, never twice the same back to back; the rhythm follows the clock; input always wakes it', () => {
    const spec = resolveDirector(card.behaviour.director);
    const m = new CompanionMachine(D3, HELD, seededRandom(7), { lift: 0.52 });
    m.setBounds(WIDE);
    const director = new Director(spec, seededRandom(11));
    const conductor = new Conductor(director, target(m));
    m.start();
    const DT = 0.5, DAY = 24 * 3600;
    let episode: string[] = [];
    const episodes: string[][] = [];
    let wasAsleep = false, asleepNight = 0, asleepActive = 0, nightTicks = 0, activeTicks = 0;
    let wakeAsked: number | null = null;
    const wakeLatencies: number[] = [];
    const rand = seededRandom(3);
    for (let t = 0; t < DAY; t += DT) {
      const hour = t / 3600;
      // Input: while active, a burst every few seconds (mouse and keys); asleep and input arrives: time the wake.
      if (activeAt(hour) && rand() < DT / 4) {
        conductor.input(t * 1000);
        if (m.state.posture === 'sleep' && wakeAsked === null) wakeAsked = t;
      }
      conductor.update(DT, t * 1000, hour);
      for (const p of m.step(DT)) episode.push(p.clip);
      const asleep = m.state.posture === 'sleep';
      if (wakeAsked !== null && m.state.posture === 'stand' && m.state.mode !== 'edge') { wakeLatencies.push(t - wakeAsked); wakeAsked = null; }
      if (asleep && !wasAsleep && episode.length) { episodes.push(episode); episode = []; }
      wasAsleep = asleep;
      if (hour < 6) { nightTicks++; if (asleep) asleepNight++; }
      if (activeAt(hour)) { activeTicks++; if (asleep) asleepActive++; }
    }
    // The V1 ground scenario: every waking episode that ends in sleep walks (with turns), fidgets, settles and sleeps.
    const full = episodes.filter((e) => e.includes('walk_forward'));
    expect(full.length).toBeGreaterThanOrEqual(2);
    for (const e of full) {
      expect(e.some((c) => FIDGETS.has(c))).toBe(true);
      // It settles into lying (straight down from standing, or from sitting) and falls asleep.
      expect(e.some((c) => INTO_LIE.has(c))).toBe(true);
      expect(e).toContain('lie_to_sleep');
    }
    // Never a pattern: no episode repeats the one before it.
    for (let i = 1; i < episodes.length; i++) expect(episodes[i]!.join(',')).not.toBe(episodes[i - 1]!.join(','));
    // The rhythm follows the clock: asleep through the small hours, awake while someone is there.
    expect(asleepNight / nightTicks).toBeGreaterThan(0.9);
    expect(asleepActive / activeTicks).toBeLessThan(0.005); // the life never drifts into sleep while someone is there
    // Input always wakes it.
    expect(wakeLatencies.length).toBeGreaterThanOrEqual(2);
    console.log(`DAY: ${episodes.length} episodes (${full.length} full V1 scenarios); asleep ${(100 * asleepNight / nightTicks).toFixed(1)}% of 0-6h, ${(100 * asleepActive / activeTicks).toFixed(1)}% while active; input to standing ${Math.min(...wakeLatencies).toFixed(1)}-${Math.max(...wakeLatencies).toFixed(1)} s`);
    expect(Math.max(...wakeLatencies)).toBeLessThan(30);
  });

  it('the director\'s tick is cheap and slow: it thinks every tickSeconds, not every frame', () => {
    const spec = resolveDirector(card.behaviour.director);
    const m = new CompanionMachine(D3, HELD, seededRandom(7), { lift: 0.52 });
    const director = new Director(spec, seededRandom(11));
    let ticks = 0;
    const counting = new Proxy(director, { get: (o, k) => (k === 'tick' ? (...a: unknown[]) => { ticks++; return (o.tick as (...x: unknown[]) => unknown).apply(o, a); } : (o as never)[k]) });
    const conductor = new Conductor(counting as Director, target(m));
    m.start();
    for (let t = 0; t < 60; t += 1 / 60) conductor.update(1 / 60, t * 1000, 15);
    expect(ticks).toBe(Math.round(60 / spec.tickSeconds));
    const n = 20_000, t0 = performance.now();
    for (let i = 0; i < n; i++) director.tick(i * 2000, 15, { idle: true, posture: 'stand', navigating: false, spots: [], ledges: [] });
    const us = ((performance.now() - t0) * 1000) / n;
    console.log(`DIRECTOR TICK: ${us.toFixed(2)} µs per tick, every ${spec.tickSeconds} s`);
    expect(us).toBeLessThan(50);
  });
});
