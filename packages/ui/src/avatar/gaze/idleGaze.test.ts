// The idle gaze (part 2, E3; L-F4: no look-at in 30 s, he stares at the camera; C-F9: head re-aims snap):
// with nothing else to look at, the companion looks at the points of interest around it on its own, at the energy's
// cadence (calm unhurried, hyper restless), never the same one twice running, and every look is eased in and out (the
// point it looks at travels from where it was looking, smoothstep, then back to rest). A higher target (a command, being
// spoken to, the cursor) or travel takes over at once. Pure: no three.js.
import { describe, it, expect } from 'vitest';
import { IDLE_GAZE, IdleGaze, type Interest } from './idleGaze.ts';
import { seededRandom } from '../companion/machine.ts';

const REST = { x: 0, y: 0.5, z: 2 };
const SPOTS: Interest[] = [
  { id: 'the ball', at: { x: 0.6, y: 0, z: 0.4 } },
  { id: 'the rock', at: { x: -0.9, y: 0.6, z: -0.3 } },
  { id: 'the branch', at: { x: 0.8, y: 0.9, z: -0.3 } },
];
const DT = 1 / 30;

/** Run an idle gaze for `seconds`; the looks it starts (time, id) and every frame's output. */
function run(g: IdleGaze, seconds: number, opts: { busy?: (t: number) => boolean; interests?: Interest[] } = {}) {
  const picks: Array<{ t: number; id: string }> = [];
  const frames: Array<{ t: number; at: { x: number; y: number; z: number } | null; id: string | null }> = [];
  for (let i = 0, t = 0; t < seconds; i++, t = i * DT) {
    const o = g.update(DT, opts.interests ?? SPOTS, REST, opts.busy?.(t) ?? false);
    if (o.picked) picks.push({ t, id: o.id! });
    frames.push({ t, at: o.at, id: o.id });
  }
  return { picks, frames };
}

describe('the idle gaze', () => {
  it('looks at things on its own, at each energy\'s cadence: calm unhurried, hyper restless; each first look inside its gap', () => {
    const rates: Record<string, number> = {};
    for (const energy of ['calm', 'lively', 'hyper'] as const) {
      const g = new IdleGaze(seededRandom(7));
      g.setEnergy(energy);
      const { picks } = run(g, 300);
      expect(picks[0]!.t).toBeLessThanOrEqual(IDLE_GAZE[energy].gapSeconds[1] + DT);
      rates[energy] = picks.length / 300;
    }
    expect(rates.calm!).toBeLessThan(rates.lively!);
    expect(rates.lively!).toBeLessThan(rates.hyper!);
    expect(rates.calm! * 30).toBeGreaterThanOrEqual(2); // at least two looks in a 30 s Calm clip, on average
  });

  it('never the same thing twice running (with three to choose from; with two, see CH-F5 below)', () => {
    const g = new IdleGaze(seededRandom(3));
    g.setEnergy('hyper');
    const { picks } = run(g, 120);
    expect(picks.length).toBeGreaterThan(10);
    picks.slice(1).forEach((p, i) => expect(p.id).not.toBe(picks[i]!.id));
  });

  it('eased: the look travels from rest to the target and back (smoothstep), then lets go; held inside the energy\'s hold', () => {
    const g = new IdleGaze(seededRandom(5));
    g.setEnergy('lively');
    const { picks, frames } = run(g, 30);
    const first = picks[0]!, target = SPOTS.find((s) => s.id === first.id)!.at;
    const at = (t: number) => frames.find((f) => Math.abs(f.t - t) < DT / 2)!;
    const dist = (p: { x: number; y: number; z: number }, q: { x: number; y: number; z: number }) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
    const whole = dist(REST, target), ease = IDLE_GAZE.lively.easeSeconds;
    expect(dist(at(first.t).at!, REST)).toBeLessThan(whole * 0.05); // the first frame is still near rest: no snap
    expect(dist(at(first.t + ease / 2).at!, REST) / whole).toBeGreaterThan(0.35); // halfway, about
    expect(dist(at(first.t + ease / 2).at!, REST) / whole).toBeLessThan(0.65);
    expect(dist(at(first.t + ease + DT).at!, target)).toBeLessThan(1e-9); // there
    // No step between two frames is more than an eased share of the longest trip (smoothstep's steepest is 1.5x linear).
    const longest = Math.max(...SPOTS.map((s) => dist(REST, s.at)));
    for (let i = 1; i < frames.length; i++) {
      const a = frames[i - 1]!.at ?? REST, b = frames[i]!.at ?? REST;
      expect(dist(a, b)).toBeLessThanOrEqual(longest * 1.5 * (DT / ease) + 1e-9);
    }
    // It lets go: back to nothing (null) before the next look, after a hold inside the range.
    const free = frames.findIndex((f) => f.t > first.t && f.at === null);
    expect(free).toBeGreaterThan(0);
    const held = frames[free]!.t - first.t - 2 * ease;
    expect(held).toBeGreaterThanOrEqual(IDLE_GAZE.lively.holdSeconds[0] - 2 * DT);
    expect(held).toBeLessThanOrEqual(IDLE_GAZE.lively.holdSeconds[1] + 2 * DT);
  });

  it('busy (a higher target, travel): no look, and the one under way lets go at once', () => {
    const g = new IdleGaze(seededRandom(9));
    g.setEnergy('hyper');
    const always = run(g, 20, { busy: () => true });
    expect(always.picks).toEqual([]);
    expect(always.frames.every((f) => f.at === null)).toBe(true);
    const g2 = new IdleGaze(seededRandom(9));
    g2.setEnergy('hyper');
    const { picks, frames } = run(g2, 20, { busy: (t) => t > 8 });
    expect(picks.every((p) => p.t <= 8)).toBe(true);
    expect(frames.filter((f) => f.t > 8 + DT).every((f) => f.at === null)).toBe(true);
  });

  it('nothing around to look at: no look', () => {
    const g = new IdleGaze(seededRandom(1));
    g.setEnergy('hyper');
    expect(run(g, 20, { interests: [] }).picks).toEqual([]);
  });

  it('a look whose target went (the ball rolled off the list) lets go, eased', () => {
    const g = new IdleGaze(seededRandom(2));
    g.setEnergy('hyper');
    let picked: string | null = null;
    for (let i = 0; i < 30 * 10 && !picked; i++) { const o = g.update(DT, SPOTS, REST, false); if (o.picked) picked = o.id; }
    expect(picked).not.toBeNull();
    const rest = SPOTS.filter((s) => s.id !== picked);
    let o = g.update(DT, rest, REST, false);
    expect(o.at).not.toBeNull(); // still easing out, from where it looked
    for (let i = 0; i < 30; i++) o = g.update(DT, rest, REST, false);
    expect(o.id === picked).toBe(false);
  });
});

/** The longest stretch of looks that step through three targets in one fixed order (A B C A B C …), in looks. */
function longestCycle3(ids: string[]): number {
  let best = 0, run = 0;
  for (let i = 2; i < ids.length; i++) {
    const distinct = ids[i] !== ids[i - 1] && ids[i] !== ids[i - 2] && ids[i - 1] !== ids[i - 2];
    if (!distinct) { run = 0; continue; }
    run = run && ids[i] === ids[i - 3] ? run + 1 : 3;
    best = Math.max(best, run);
  }
  return best;
}

/** The longest stretch of looks that strictly alternate between two targets (A B A B …), in looks. */
function longestAlternation(ids: string[]): number {
  let best = Math.min(ids.length, 2), run = 2;
  for (let i = 2; i < ids.length; i++) {
    run = ids[i] === ids[i - 2] && ids[i] !== ids[i - 1] ? run + 1 : 2;
    best = Math.max(best, run);
  }
  return best;
}

// The chain film (CH-F5): the gaze swung play_patch ↔ ball strictly for 12 looks (156.2–227.1 s), and 23 of 27 looks
// went to those two. With only two in reach, "never twice running" forces the alternation; with more, a uniform draw
// that only shuns the last still lets two of them take turns.
describe('the idle gaze never falls into a rotation (CH-F5)', () => {
  const lively = (seed: number) => { const g = new IdleGaze(seededRandom(seed)); g.setEnergy('lively'); return g; };
  const looks = (g: IdleGaze, interests: Interest[], n: number) => {
    const ids: string[] = [];
    for (let i = 0; ids.length < n && i < 200_000; i++) { const o = g.update(DT, interests, REST, false); if (o.picked) ids.push(o.id!); }
    return ids;
  };

  it('two in reach: over 60 looks, never a strict alternation of more than 8, never the same three times running', () => {
    const two = SPOTS.slice(0, 2);
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const ids = looks(lively(seed), two, 60);
      expect(ids).toHaveLength(60);
      expect(longestAlternation(ids), `seed ${seed}: ${ids.join(' ')}`).toBeLessThanOrEqual(8);
      for (let i = 2; i < ids.length; i++) expect(ids[i] === ids[i - 1] && ids[i] === ids[i - 2], `seed ${seed}: ${ids.join(' ')}`).toBe(false);
    }
  });

  // Calm r4 (N7): with three in reach the recency pick stepped ball → peek_grass → play_patch for 10 looks running.
  it('three in reach: over 60 looks, no fixed three-step order of more than 6 looks, each gets at least 20%, never twice running', () => {
    const three = SPOTS.slice(0, 3);
    expect(three).toHaveLength(3);
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const ids = looks(lively(seed), three, 60);
      expect(ids).toHaveLength(60);
      const share = (id: string) => ids.filter((x) => x === id).length / ids.length;
      for (const s of three) expect(share(s.id), `seed ${seed} ${s.id}: ${ids.join(' ')}`).toBeGreaterThanOrEqual(0.2);
      ids.slice(1).forEach((id, i) => expect(id).not.toBe(ids[i]));
      expect(longestCycle3(ids), `seed ${seed}: ${ids.join(' ')}`).toBeLessThanOrEqual(6);
    }
  });

  it('four in reach: over 60 looks each gets its share (no two take it between them), never twice running, never a strict alternation of more than 4', () => {
    const four: Interest[] = [...SPOTS, { id: 'the cloud', at: { x: -0.4, y: 1.8, z: -1 } }];
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const ids = looks(lively(seed), four, 60);
      const share = (id: string) => ids.filter((x) => x === id).length / ids.length;
      for (const s of four) expect(share(s.id), `seed ${seed} ${s.id}: ${ids.join(' ')}`).toBeGreaterThanOrEqual(0.15);
      ids.slice(1).forEach((id, i) => expect(id).not.toBe(ids[i]));
      expect(longestAlternation(ids), `seed ${seed}: ${ids.join(' ')}`).toBeLessThanOrEqual(4);
    }
  });
});
