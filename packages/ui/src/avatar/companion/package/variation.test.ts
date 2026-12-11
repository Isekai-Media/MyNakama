// Per-clip variation (VARIATION.md, frozen) in the state machine, with a fixture tolerances file (the animation package
// publishes D3's): a one-shot draws its speed and amplitude once per play inside its row, and the machine times its end
// by the drawn speed; an edge varies its speed only; the base loop draws a speed at each seam and eases to it over 0.5 s
// (its seams stay exact); a clip with no row is never varied; with no file, nothing changes.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { readCompanion, type CompanionData } from '../behaviour.ts';
import { CompanionMachine, seededRandom, type Play } from '../machine.ts';
import { EasedRate, variationFrom } from './variation.ts';

const card = JSON.parse(readFileSync(new URL('../../../../../../packages/ui/src/avatar/companion/fixtures/legacy-d3/creature.json', import.meta.url), 'utf8'));
const D3: CompanionData = readCompanion(card).data!;
const HELD = new Map<string, number>(Object.entries({
  stand_idle: 8, curious_tilt: 4, look_around: 8, stretch_yawn: 4, sit_idle: 8, lie_idle: 8, stand_to_sit: 5.5, stand_to_lie: 6.4,
  tail_flick: 4, walk_forward: 0.667, wing_settle: 4, sit_to_lie: 4, lie_to_sit: 4, sit_to_stand: 4, lie_to_sleep: 8, sleep: 12,
  sleep_to_lie: 4, lie_to_stand: 4, turn_in_place_left_90: 4, turn_in_place_right_90: 4, react_chirp: 4, react_attention: 4,
}));
const TOLERANCES = {
  version: 1, companion: 'd3', clips: {
    stand_idle: { kind: 'loop', speed: [0.9, 1.1], amplitude: [0.85, 1] },
    tail_flick: { kind: 'oneshot', speed: [0.8, 1.25], amplitude: [0.7, 1] },
    wing_settle: { kind: 'oneshot', speed: [0.8, 1.25] },
    stand_to_sit: { kind: 'edge', speed: [0.9, 1.1] },
    turn_in_place_left_90: { kind: 'turn', vary: false },
  },
};
const run = (m: CompanionMachine, seconds: number, each: (p: Play[], t: number) => void, dt = 1 / 30) => { for (let t = 0; t < seconds; t += dt) each(m.step(dt), t); };

describe('the eased rate (the base loop\'s speed between draws)', () => {
  it('clip time and wall time are exact inverses, through an ease and after it', () => {
    const r = new EasedRate(0.5);
    r.set(1);
    r.retarget(1.1);
    for (const clip of [0.1, 0.3, 0.55, 2]) expect(r.clipIn(r.wallFor(clip))).toBeCloseTo(clip, 9);
    r.advance(0.2);
    for (const clip of [0.05, 0.4, 3]) expect(r.clipIn(r.wallFor(clip))).toBeCloseTo(clip, 9);
  });
  it('the rate never jumps: a new draw eases from where it is, over 0.5 s', () => {
    const r = new EasedRate(0.5);
    r.set(0.9);
    r.retarget(1.1);
    let prev = r.now;
    for (let t = 0; t < 1; t += 0.01) { r.advance(0.01); expect(Math.abs(r.now - prev)).toBeLessThanOrEqual(0.2 * 0.01 / 0.5 + 1e-12); prev = r.now; }
    expect(r.now).toBe(1.1);
  });
});

describe('variation in the machine (a fixture tolerances file)', () => {
  const vary = variationFrom(TOLERANCES)!;
  it('one-shots: speed and amplitude drawn inside the row, once per play; the machine ends them by the drawn speed', () => {
    const seen: Array<{ clip: string; speed: number; amplitude: number; lasted: number }> = [];
    for (const seed of [5, 6, 7]) {
    const m = new CompanionMachine(D3, HELD, seededRandom(seed), { lift: 0.52, variation: vary });
    m.start();
    let open: { clip: string; at: number } | null = null;
    run(m, 1800, (plays, t) => {
      for (const p of plays) {
        if (open) { const d = m.drawnFor(open.clip); seen.push({ clip: open.clip, ...d, lasted: t - open.at }); open = null; }
        if (p.reason === 'fidget' && (p.clip === 'tail_flick' || p.clip === 'wing_settle')) open = { clip: p.clip, at: t };
      }
    });
    }
    const flicks = seen.filter((s) => s.clip === 'tail_flick');
    expect(flicks.length).toBeGreaterThan(3);
    for (const s of flicks) {
      expect(s.speed).toBeGreaterThanOrEqual(0.8); expect(s.speed).toBeLessThanOrEqual(1.25);
      expect(s.amplitude).toBeGreaterThanOrEqual(0.7); expect(s.amplitude).toBeLessThanOrEqual(1);
      expect(s.lasted).toBeCloseTo(4 / s.speed, 1); // to the frame
    }
    expect(new Set(flicks.map((s) => s.speed.toFixed(4))).size).toBeGreaterThan(1); // never the same twice
    for (const s of seen.filter((x) => x.clip === 'wing_settle')) expect(s.amplitude).toBe(1); // a knob left out is not varied
  });
  it('a clip with no row is never varied; a refusing row neither', () => {
    const m = new CompanionMachine(D3, HELD, seededRandom(5), { lift: 0.52, variation: vary });
    m.start();
    run(m, 600, () => undefined);
    expect(m.drawnFor('curious_tilt')).toEqual({ speed: 1, amplitude: 1 });
    expect(m.drawnFor('turn_in_place_left_90')).toEqual({ speed: 1, amplitude: 1 });
  });
  it('the base loop: a speed drawn at each seam, inside the row, eased (never a jump)', () => {
    const m = new CompanionMachine(D3, HELD, seededRandom(9), { lift: 0.52, variation: vary });
    m.setLife(false);
    m.start();
    const rates = new Set<string>();
    let prev = m.baseRateNow;
    run(m, 120, () => {
      const r = m.baseRateNow;
      expect(r).toBeGreaterThanOrEqual(0.9 - 1e-9); expect(r).toBeLessThanOrEqual(1.1 + 1e-9);
      expect(Math.abs(r - prev)).toBeLessThanOrEqual(0.2 * (1 / 30) / 0.5 + 1e-9);
      rates.add(r.toFixed(3)); prev = r;
    });
    expect(rates.size).toBeGreaterThan(3);
  });
  it('an edge varies its speed only, and the machine times it by that speed', () => {
    const m = new CompanionMachine(D3, HELD, seededRandom(5), { lift: 0.52, variation: vary });
    m.start();
    let at: number | null = null, lasted = 0, speed = 0;
    run(m, 1200, (plays, t) => {
      for (const p of plays) {
        if (at !== null && lasted === 0) { lasted = t - at; speed = m.drawnFor('stand_to_sit').speed; }
        if (p.clip === 'stand_to_sit' && at === null) at = t;
      }
    });
    expect(at).not.toBeNull();
    expect(speed).toBeGreaterThanOrEqual(0.9); expect(speed).toBeLessThanOrEqual(1.1);
    expect(lasted).toBeCloseTo(5.5 / speed, 1);
    expect(m.drawnFor('stand_to_sit').amplitude).toBe(1);
  });
  it('no tolerances file: the machine plays exactly as before (the same seeded plays)', () => {
    const a = new CompanionMachine(D3, HELD, seededRandom(3), { lift: 0.52 }), b = new CompanionMachine(D3, HELD, seededRandom(3), { lift: 0.52, variation: variationFrom(undefined) ?? undefined });
    a.start(); b.start();
    const pa: string[] = [], pb: string[] = [];
    run(a, 900, (p) => pa.push(...p.map((x) => `${x.clip}@${x.at.toFixed(3)}`)));
    run(b, 900, (p) => pb.push(...p.map((x) => `${x.clip}@${x.at.toFixed(3)}`)));
    expect(pb).toEqual(pa);
  });
  it('a bad file is refused with its reasons', () => {
    const errors: string[] = [];
    expect(variationFrom({ version: 1, companion: 'd3', clips: { stand_to_sit: { kind: 'edge', amplitude: [0.8, 1] } } }, (e) => errors.push(e))).toBeNull();
    expect(errors.join()).toMatch(/amplitude/);
  });
});
