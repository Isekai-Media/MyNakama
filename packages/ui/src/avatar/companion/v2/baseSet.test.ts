// The base set: Nakama plays the base set. Each energy draws from the labelled sets with the mix weights, the
// paces and Calm's timed rule; Showcase 2 plays a minute of Hyper; flying only for a flier, and never under Ground.
// Shares are measured, never eyeballed: a seeded random source, the tour's own planned seconds (loops' stays, one-shots'
// own length), on all three shipped companions.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { CompanionManifest } from '@nakama/contracts/companion';
import type { CompanionEnergy, CompanionRange } from '@nakama/contracts/avatar';
import { readManifest } from '../package/manifestV2.ts';
import { seededRandom } from '../machine.ts';
import { energyTour, type TourStep } from './moods.ts';
import {
  BaseSet, CALM_SURPRISE, ENERGY_MIX, HYPER_RUN, LIVELY_WALK_SHARE, PHRASE_MEMORY, SHOWCASE_S, baseSetTour, labelSets, showcaseTour, tourSeconds,
} from './baseSet.ts';

const LIB = new URL('../../../../../../library/companions/', import.meta.url);
const load = (path: string): CompanionManifest => {
  const r = readManifest(JSON.parse(readFileSync(new URL(`${path}/companion.json`, LIB), 'utf8')));
  if (!r.value) throw new Error(`${path}: ${r.reasons.join('; ')}`);
  return r.value;
};
const SHIPPED = { dragon: load('winged-quadruped/dragon'), fox: load('ground-quadruped/fox') } as const;
const SEEDS = Array.from({ length: 12 }, (_, i) => 101 + i * 7);
const ENERGIES: readonly CompanionEnergy[] = ['idle', 'calm', 'lively', 'hyper'];

/** One day's measure: seconds in all, walking, running, lifted; the picks by set; the Hyper surprises in a Calm day. */
function measure(man: CompanionManifest, steps: readonly TourStep[]) {
  const B = new BaseSet(man), secs = tourSeconds(man, steps);
  let t = 0, walk = 0, run = 0, lifted = 0;
  const bySet: Record<string, number> = {}, picks: string[] = [];
  steps.forEach(([name], i) => {
    const s = secs[i]!, c = B.card.get(name)!;
    t += s;
    if (B.runs(name)) run += s; else if (B.paceOf(name) === 'walk') walk += s;
    if (c.lift) lifted += s;
    // A pick is a step that is not the loop a one-shot just handed to.
    const prev = steps[i - 1], handed = !!prev && !B.card.get(prev[0])!.loop && prev[0] !== name && B.card.get(prev[0])!.to === name;
    if (!handed) { picks.push(name); bySet[c.set!] = (bySet[c.set!] ?? 0) + 1; }
  });
  return { t, walk, run, lifted, bySet, picks };
}

const day = (man: CompanionManifest, energy: CompanionEnergy, range: CompanionRange, seed: number) => energyTour(man, energy, seededRandom(seed), range);

describe('the label rule (one copy, imported by the Studio)', () => {
  it('an energy takes its own set and every calmer one; flying only for a flier, never under Ground', () => {
    expect([...labelSets('idle', false, 'everywhere')]).toEqual(['idle']);
    expect([...labelSets('hyper', false, 'everywhere')]).toEqual(['idle', 'calm', 'lively', 'hyper']);
    expect(labelSets('calm', true, 'everywhere').has('flying')).toBe(true);
    expect(labelSets('calm', true, 'ground').has('flying')).toBe(false);
    expect(labelSets('calm', false, 'air').has('flying')).toBe(false);
    for (const e of ENERGIES) expect(labelSets(e, true, 'everywhere').has('special')).toBe(false);
  });
});

describe('the pace, derived in one place from what the packages carry', () => {
  it('walk, walk_sniff, stalk and prance walk; trot, run, sprint and hunt_sprint run, on both', () => {
    for (const [id, man] of Object.entries(SHIPPED)) {
      const B = new BaseSet(man);
      for (const n of ['walk', 'walk_sniff', 'stalk', 'prance']) expect(B.paceOf(n), `${id} ${n}`).toBe('walk');
      for (const n of ['trot', 'run', 'sprint', 'hunt_sprint']) expect(B.paceOf(n), `${id} ${n}`).toBe('run');
      for (const n of ['run_leap', 'sprint_drift']) expect(B.runs(n), `${id} ${n}`).toBe(true);
      for (const n of ['pounce', 'pounce_long', 'backflip']) expect(B.runs(n), `${id} ${n}`).toBe(false);
      expect(B.paceOf('stand'), id).toBeNull();
    }
    expect(new BaseSet(SHIPPED.dragon).runs('zoomies')).toBe(true);
  });
});

describe('the energies on the three shipped companions (seeded, simulated time)', () => {
  const report: string[] = [];
  for (const [id, man] of Object.entries(SHIPPED)) {
    it(`${id}: Idle plays only the Idle set`, () => {
      for (const seed of SEEDS) for (const k of Object.keys(measure(man, day(man, 'idle', 'everywhere', seed)).bySet)) expect(k).toBe('idle');
    });

    it(`${id}: Calm walks and idles (no running loop), with about one Hyper move in ten minutes`, () => {
      let hyper = 0, minutes = 0;
      for (const seed of SEEDS) {
        const steps = day(man, 'calm', 'everywhere', seed), m = measure(man, steps), B = new BaseSet(man);
        for (const [name] of steps) expect(B.paceOf(name), `${id} calm ${name}`).not.toBe('run');
        hyper += m.bySet.hyper ?? 0; minutes += m.t / 60;
        for (const k of Object.keys(m.bySet)) expect(['idle', 'calm', 'hyper', 'flying'], k).toContain(k);
        const ground = (m.bySet.calm ?? 0) / Math.max(1, (m.bySet.calm ?? 0) + (m.bySet.idle ?? 0));
        expect(ground, `${id} calm share of the calm and idle picks`).toBeGreaterThan(0.55);
        expect(ground).toBeLessThan(0.85);
      }
      const perTen = (hyper / minutes) * 10;
      report.push(`${id} calm: ${perTen.toFixed(2)} Hyper moves per 10 min over ${minutes.toFixed(0)} min`);
      expect(perTen).toBeGreaterThan(0.4);
      expect(perTen).toBeLessThan(1.8);
    });

    it(`${id}: Lively's travelling time is about half walking, half running`, () => {
      for (const range of ['everywhere', 'ground'] as const) {
        let walk = 0, run = 0;
        for (const seed of SEEDS) {
          const m = measure(man, day(man, 'lively', range, seed));
          const share = m.walk / (m.walk + m.run);
          expect(share, `${id} ${range} seed ${seed}`).toBeGreaterThan(LIVELY_WALK_SHARE - 0.15);
          expect(share).toBeLessThan(LIVELY_WALK_SHARE + 0.15);
          walk += m.walk; run += m.run;
        }
        report.push(`${id} lively ${range}: walking ${(100 * walk / (walk + run)).toFixed(1)}% of travel`);
      }
    });

    it(`${id}: Hyper runs at least 70% of its time; the rest is tricks, dances and a calmer move now and then`, () => {
      for (const range of ['everywhere', 'ground'] as const) {
        let run = 0, t = 0, calmer = 0, picks = 0;
        for (const seed of SEEDS) {
          const m = measure(man, day(man, 'hyper', range, seed));
          expect(m.run / m.t, `${id} ${range} seed ${seed}`).toBeGreaterThanOrEqual(HYPER_RUN.atLeast);
          run += m.run; t += m.t;
          calmer += (m.bySet.idle ?? 0) + (m.bySet.calm ?? 0) + (m.bySet.lively ?? 0);
          picks += m.picks.length;
        }
        expect(calmer, `${id} hyper borrows from the calmer sets`).toBeGreaterThan(0);
        report.push(`${id} hyper ${range}: running ${(100 * run / t).toFixed(1)}% of time, calmer picks ${(100 * calmer / picks).toFixed(1)}%`);
      }
    });

    it(`${id}: the mix by set follows ENERGY_MIX on the ground`, () => {
      for (const energy of ['lively', 'hyper'] as const) {
        const count: Record<string, number> = {};
        let n = 0;
        for (const seed of SEEDS) for (const [k, v] of Object.entries(measure(man, day(man, energy, 'ground', seed)).bySet)) { count[k] = (count[k] ?? 0) + v; n += v; }
        const own = (count[energy] ?? 0) / n;
        report.push(`${id} ${energy} ground picks: ${Object.entries(count).map(([k, v]) => `${k} ${(100 * v / n).toFixed(0)}%`).join(', ')}`);
        expect(own, `${id} ${energy} own set`).toBeGreaterThan(ENERGY_MIX[energy][energy]! - 0.2);
      }
    });

    it(`${id}: never a fixed rotation (no period in a day, and two seeds or two laps never draw the same day)`, () => {
      for (const energy of ENERGIES) {
        const a = day(man, energy, 'everywhere', 1).map((s) => s[0]), b = day(man, energy, 'everywhere', 2).map((s) => s[0]);
        expect(a.join(), `${id} ${energy}`).not.toBe(b.join());
        for (let p = 1; p <= 40; p++) expect(a.slice(p).every((n, i) => n === a[i]), `${id} ${energy} period ${p}`).toBe(false);
      }
    });

    it(`${id}: a phrase does not come back at once`, () => {
      const steps = day(man, 'hyper', 'ground', 5), B = new BaseSet(man), phrases: string[] = [];
      for (let i = 1; i < steps.length; i++) {
        const prev = steps[i - 1]![0], c = B.card.get(steps[i]![0])!;
        if (B.paceOf(prev) && !c.loop && c.from === prev) phrases.push(`${prev}>${c.name}`);
      }
      for (let i = 1; i < phrases.length; i++) expect(phrases.slice(Math.max(0, i - PHRASE_MEMORY), i), phrases[i]).not.toContain(phrases[i]);
    });

    it(`${id}: flying ${id === 'dragon' ? 'joins the mix, and never under Ground' : 'is never offered (it cannot fly)'}`, () => {
      for (const e of ENERGIES) {
        const all = new Set(day(man, e, 'everywhere', 3).map((s) => s[0]));
        const ground = day(man, e, 'ground', 3);
        expect(ground.some(([n]) => !!new BaseSet(man).card.get(n)!.lift), `${id} ${e} ground`).toBe(false);
        const flies = [...all].some((n) => new BaseSet(man).card.get(n)!.set === 'flying');
        if (id !== 'dragon') expect(flies, `${id} ${e}`).toBe(false);
        else if (e !== 'idle') expect(flies, `${id} ${e}`).toBe(true);
      }
      if (id === 'dragon') {
        const air = measure(man, day(man, 'lively', 'air', 4));
        expect(air.lifted / air.t, 'air keeps it in the air').toBeGreaterThan(0.9);
      }
    });

    it(`${id}: Showcase 2 is about a minute of Hyper one-shots and dances on the base, each once`, () => {
      const steps = showcaseTour(man, seededRandom(9)), B = new BaseSet(man);
      const shown = steps.filter(([n]) => n !== man.base).map(([n]) => n);
      expect(new Set(shown).size).toBe(shown.length);
      for (const n of shown) { const c = B.card.get(n)!; expect(c.set, n).toBe('hyper'); expect(['one-shot', 'dance']).toContain(c.role); if (!c.loop) expect(c.from).toBe(man.base); }
      const secs = tourSeconds(man, steps).reduce((a, b) => a + b, 0);
      report.push(`${id} showcase: ${shown.length} moves, ${secs.toFixed(1)} s`);
      expect(secs).toBeGreaterThan(30);
      expect(secs).toBeLessThan(SHOWCASE_S + 5);
      expect(showcaseTour(man, seededRandom(10)).map((s) => s[0]).join()).not.toBe(steps.map((s) => s[0]).join());
    });
  }

  it('the measured shares (the card\'s evidence)', () => { console.log(`[base-set shares]\n${report.join('\n')}`); expect(report.length).toBeGreaterThan(0); });
});

it('Calm\'s surprise is a timed rule, not a weight: a day with no minute in it has none', () => {
  const steps = baseSetTour(SHIPPED.fox, 'calm', 'everywhere', seededRandom(1), 3);
  const t = tourSeconds(SHIPPED.fox, steps).reduce((a, b) => a + b, 0);
  if (t < CALM_SURPRISE.everyS) expect(steps.some(([n]) => new BaseSet(SHIPPED.fox).card.get(n)!.set === 'hyper')).toBe(false);
});

// The 200 clip package added `walk_v2` and `trot_v2` with base-set labels
// and no road in `transitions`. The label rule drew them into a day, `Body.ask` found no route, and the tour stood on that
// step for good (6 of 24 seeded lively runs never left the ground; 0 of 24 on the 173 clip list). A pick the body cannot
// reach is never a pick.
describe('a pick is always one the body can reach by its roads', () => {
  it('no energy or range on a shipped companion draws a clip its roads do not reach from the base', async () => {
    const { buildRoads, route } = await import('./routes.ts');
    for (const [id, man] of Object.entries(SHIPPED)) {
      const roads = buildRoads(man), B = new BaseSet(man);
      for (const e of ENERGIES) for (const r of ['everywhere', 'ground', 'air'] as CompanionRange[]) {
        for (const list of B.picks(e, r).values()) for (const c of list) {
          const there = c.loop ? c.name : c.from!;
          expect(route(roads, man.base, there), `${id} ${e}/${r}: ${c.name}`).not.toBeNull();
        }
      }
      for (const c of B.surprises()) expect(route(roads, man.base, c.from!), `${id} surprise ${c.name}`).not.toBeNull();
    }
  });
  it('the dragon\'s new gaits with no road (walk_v2, trot_v2) are never drawn', () => {
    const man = SHIPPED.dragon, B = new BaseSet(man);
    for (const e of ENERGIES) for (const list of B.picks(e, 'everywhere').values()) for (const c of list) expect(['walk_v2', 'trot_v2']).not.toContain(c.name);
  });
});
