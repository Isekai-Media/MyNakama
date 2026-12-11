// Engine card 3, slice 4: postures and sleep on the state machine (pure core, headless).
// Fixture durations are D3's prop.glb as promoted (stand_idle, sit_idle, lie_idle 8 s; sleep 12 s; stand_to_sit 5.5 s;
// stand_to_lie 6.4 s; lie_to_sleep 8 s; the other edges 4 s). The posture data names clips as prop.glb holds them today.
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { readCompanion, validateBehaviour, validatePostures, type CompanionData } from './behaviour.ts';
import { CompanionMachine, seededRandom, type Play } from './machine.ts';
import { resolvePostures, routeBetween } from './postures.ts';

const FPS = 60;
const LIFT = 0.52;
const postures = {
  states: {
    stand: { loop: 'stand_idle', dwellSeconds: [30, 30], next: { sit: 1 } },
    sit: { loop: 'sit_idle', dwellSeconds: [20, 20], next: { lie: 1 }, fidgets: [{ clip: 'sit_scratch', weight: 1 }] },
    lie: { loop: 'lie_idle', dwellSeconds: [20, 20], next: { sleep: 1 } },
    sleep: { loop: 'sleep', dwellSeconds: [30, 30], next: { stand: 1 } },
  },
  edges: [
    { from: 'stand', to: 'sit', clip: 'stand_to_sit' },
    { from: 'stand', to: 'lie', clip: 'stand_to_lie' },
    { from: 'sit', to: 'stand', clip: 'sit_to_stand' },
    { from: 'sit', to: 'lie', clip: 'sit_to_lie' },
    { from: 'lie', to: 'sit', clip: 'lie_to_sit' },
    { from: 'lie', to: 'stand', clip: 'lie_to_stand' },
    { from: 'lie', to: 'sleep', clip: 'lie_to_sleep' },
    { from: 'sleep', to: 'lie', clip: 'sleep_to_lie' },
  ],
  fades: { edge: 0.3, rest: 0.3 },
};
const walk = { clip: 'walk_forward', weight: 3, distance: [0.3, 0.8], bounds: { x: [-0.8, 0.8], z: [-0.25, 0.25] }, forward: '+z', turnDegPerSecond: 90, settleFacing: true, fades: { start: 0.3, stop: 0.3 } };
const flight = {
  clips: { takeOff: 'stand_to_hover', hover: 'hover', land: 'hover_to_stand' }, rootBone: 'Root', weight: 2,
  airSeconds: [6, 8], hoverSeconds: [1, 2], legDistance: [0.4, 1.0],
  bounds: { x: [-1, 1], y: [0.3, 1.0], z: [-0.3, 0.3] }, landBounds: { x: [-0.8, 0.8], z: [-0.25, 0.25] },
  climbUnitsPerSecond: 0.15, turnDegPerSecond: 120, settleFacing: true,
  fades: { takeOff: 0.3, hover: 0.4, fly: 0.4, land: 0.3, stand: 0.3 },
};
const behaviour = {
  version: 1, gapSeconds: [2, 5], interruptQueue: 1,
  fidgets: [{ clip: 'tail_flick', weight: 3 }, { clip: 'curious_tilt', weight: 2 }],
  fades: { fidget: 0.3, return: 0.3, interrupt: 0.25, interruptReturn: 0.4 },
  interrupts: { follow: ['react_chirp', 'curious_tilt'], raid: ['react_chirp', 'curious_tilt'], mention: ['react_attention', 'curious_tilt'] },
  walk, flight, postures,
};
const card = { id: 'fixture', baseLoop: 'stand_idle', behaviour, clips: [], speeds: { walk_forward: { groundSpeedUnitsPerSecond: 0.24, strideUnits: 0.16 } } };
const HELD = new Map<string, number>([
  ['stand_idle', 8], ['sit_idle', 8], ['lie_idle', 8], ['sleep', 12],
  ['stand_to_sit', 5.5], ['stand_to_lie', 6.4], ['sit_to_stand', 4], ['sit_to_lie', 4], ['lie_to_sit', 4], ['lie_to_stand', 4], ['lie_to_sleep', 8], ['sleep_to_lie', 4],
  ['tail_flick', 4], ['curious_tilt', 4], ['sit_scratch', 4], ['walk_forward', 2 / 3],
  ['stand_to_hover', 1.5], ['hover', 3], ['hover_to_stand', 1.2],
]);
const without = (...names: string[]) => new Map([...HELD].filter(([n]) => !names.includes(n)));
type Card = typeof card & { behaviour: Record<string, unknown> };
const data = (edit: (c: Card) => void = () => undefined): CompanionData => {
  const c = structuredClone(card) as Card;
  edit(c);
  const { data: d, reasons } = readCompanion(c);
  if (!d) throw new Error(reasons.join('; '));
  return d;
};
const machine = (d = data(), held = HELD, seed = 7) => new CompanionMachine(d, held, seededRandom(seed), { lift: LIFT });
const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) < eps;
const whole = (t: number, cycle: number) => near(t / cycle, Math.round(t / cycle), 1e-6);

interface Frame { t: number; posture: string; mode: string }
/** Step at FPS for `seconds`, recording every Play and the posture each frame; inject interrupts at clock times or when a predicate first holds. */
function run(m: CompanionMachine, seconds: number, events: Array<{ at?: number; when?: (f: Frame) => boolean; kind: string }> = []) {
  const plays: Play[] = [m.start()];
  const frames: Frame[] = [];
  const results: Array<{ at: number; kind: string; outcome: string; reason?: string }> = [];
  const pending = [...events];
  for (let f = 0; f < seconds * FPS; f++) {
    plays.push(...m.step(1 / FPS));
    const t = (f + 1) / FPS;
    const frame = { t, posture: m.state.posture, mode: m.state.mode };
    for (const e of [...pending]) {
      if (e.at !== undefined ? e.at <= t + 1e-9 : e.when!(frame)) {
        pending.splice(pending.indexOf(e), 1);
        const r = m.interrupt(e.kind);
        results.push({ at: t, kind: e.kind, outcome: r.outcome, ...('reason' in r ? { reason: r.reason } : {}) });
        if (r.outcome === 'playing') plays.push(r.play);
      }
    }
    frames.push(frame);
  }
  return { plays, frames, results };
}

describe('posture data', () => {
  it('accepts the fixture postures block and the whole behaviour with interrupt preference lists', () => {
    expect(validatePostures(postures)).toEqual([]);
    expect(validateBehaviour(behaviour)).toEqual([]);
  });

  it('refuses a bad postures block with every reason, never throwing', () => {
    const bad = {
      states: { stand: { loop: '', dwellSeconds: [5, 1], next: { nowhere: 1, stand: 1 } }, sit: { loop: 'sit_idle', dwellSeconds: [1, 2], next: { stand: 0 }, fidgets: [{ clip: 'x', weight: 0 }] } },
      edges: [{ from: 'stand', to: 'sit', clip: 'stand_to_sit' }, { from: 'stand', to: 'sit', clip: 'other' }, { from: 'sit', to: 'moon', clip: 'y' }, { from: 'sit', to: 'sit', clip: 'z' }, { from: 'sit', to: 'stand' }],
      fades: { edge: 0, rest: 3 },
    };
    const errors = validatePostures(bad);
    for (const word of ['loop', 'dwellSeconds', "'nowhere'", 'itself', 'weight', 'fidgets', 'twice', "'moon'", 'clip', 'hard cut']) {
      expect(errors.some((e) => e.includes(word)), `${word}: ${errors.join(' | ')}`).toBe(true);
    }
    expect(validatePostures(null)).toEqual(['behaviour.postures must be an object']);
    expect(validateBehaviour({ ...behaviour, interrupts: { follow: [], raid: ['a', ''] } }).some((e) => e.includes('interrupts.follow'))).toBe(true);
  });
});

describe('the posture graph, resolved against the model', () => {
  it('today\'s graph: every posture usable; lie → stand is the one direct lie_to_stand, sleep → stand goes through lie', () => {
    const { postures: p, notes, off } = resolvePostures(data(), HELD);
    expect(off).toBeNull();
    expect(notes).toEqual([]);
    expect(p!.home).toBe('stand');
    expect([...p!.states.keys()].sort()).toEqual(['lie', 'sit', 'sleep', 'stand']);
    expect(routeBetween(p!, 'lie', 'stand')!.map((e) => e.clip)).toEqual(['lie_to_stand']);
    expect(routeBetween(p!, 'sleep', 'stand')!.map((e) => e.clip)).toEqual(['sleep_to_lie', 'lie_to_stand']);
    expect(routeBetween(p!, 'stand', 'sleep')!.map((e) => e.clip)).toEqual(['stand_to_lie', 'lie_to_sleep']);
    expect(routeBetween(p!, 'sit', 'sit')).toEqual([]);
  });

  it('with lie_to_stand removed the route is found, never hard-coded: lie_to_sit then sit_to_stand', () => {
    const { postures: p, notes } = resolvePostures(data(), without('lie_to_stand'));
    expect(routeBetween(p!, 'lie', 'stand')!.map((e) => e.clip)).toEqual(['lie_to_sit', 'sit_to_stand']);
    expect(routeBetween(p!, 'sleep', 'stand')!.map((e) => e.clip)).toEqual(['sleep_to_lie', 'lie_to_sit', 'sit_to_stand']);
    expect(notes).toEqual(["edge lie → stand is off: the model does not hold 'lie_to_stand' yet"]);
  });

  it('a missing edge clip disables only that edge; a posture it strands is off with the reason; nothing throws', () => {
    const a = resolvePostures(data(), without('sit_to_lie'));
    expect([...a.postures!.states.keys()].sort()).toEqual(['lie', 'sit', 'sleep', 'stand']);
    expect(routeBetween(a.postures!, 'sit', 'lie')!.map((e) => e.clip)).toEqual(['sit_to_stand', 'stand_to_lie']);
    expect(a.notes).toEqual(["edge sit → lie is off: the model does not hold 'sit_to_lie' yet"]);
    // No way back up from sleep: sleep is off (it would strand the companion), everything else stays.
    const b = resolvePostures(data(), without('sleep_to_lie'));
    expect([...b.postures!.states.keys()].sort()).toEqual(['lie', 'sit', 'stand']);
    expect(b.notes).toContain("posture 'sleep' is off: no route from it back to 'stand'");
    expect(routeBetween(b.postures!, 'lie', 'sleep')).toBeNull();
    // Its loop not promoted: the posture is off and its edges with it.
    const c = resolvePostures(data(), without('sleep'));
    expect(c.notes).toContain("posture 'sleep' is off: the model does not hold its loop 'sleep' yet");
    expect(c.postures!.edges.some((e) => e.to === 'sleep' || e.from === 'sleep')).toBe(false);
    // Nothing but the home posture left: postures off as a whole, with every reason.
    const d = resolvePostures(data(), without('stand_to_sit', 'stand_to_lie'));
    expect(d.postures).toBeNull();
    expect(d.off).toBe("no posture beyond 'stand' is reachable");
    // No posture rests on the base loop: off.
    const e = resolvePostures(data((c2) => { (c2.behaviour.postures as typeof postures).states.stand.loop = 'resting_idle'; }), HELD);
    expect(e.off).toBe("no posture rests on the base loop 'stand_idle'");
  });
});

describe('postures on the state machine', () => {
  it('the life cycle: stand, sit, lie, sleep, and back up through lie, every change on a seam with no jump', () => {
    const m = machine();
    expect(m.posturesUnavailable).toBeNull();
    const { plays, frames } = run(m, 600);
    const line = plays.map((p) => `${p.at.toFixed(2)}s ${p.reason}:${p.clip}${p.fade ? ` fade ${p.fade}` : ''}${p.atSeam ? '' : ' CUT-IN'}`);
    console.log(`[companion-postures] seed 7, 600 s at ${FPS} fps\n${line.join('\n')}`);
    const edges = plays.filter((p) => p.reason === 'edge');
    expect(edges.map((p) => p.clip).slice(0, 5)).toEqual(['stand_to_sit', 'sit_to_lie', 'lie_to_sleep', 'sleep_to_lie', 'lie_to_stand']);
    expect(new Set(frames.map((f) => f.posture))).toEqual(new Set(['stand', 'sit', 'lie', 'sleep']));
    // Seam to seam: an edge leaves a loop after whole cycles of it (or right at another edge's end), plays whole,
    // and the next change comes exactly at the edge's end, on the destination loop's first frame.
    let loopSince = 0, loopCycle = 8;
    for (let i = 1; i < plays.length; i++) {
      const p = plays[i]!, prev = plays[i - 1]!;
      expect(p.atSeam, `${p.reason}:${p.clip} at ${p.at}`).toBe(true);
      expect(p.fade).toBeGreaterThan(0);
      if (p.reason === 'edge') {
        expect(p.loop).toBe(false);
        expect(p.fade).toBe(postures.fades.edge);
        if (prev.loop) {
          expect(whole(p.at - loopSince, loopCycle), `${p.clip} left '${prev.clip}' off its seam at ${p.at}`).toBe(true);
          // Never a zero-length loop between a clip and an edge: the loop plays at least one whole cycle first.
          expect(p.at - loopSince, `${p.clip} left '${prev.clip}' the instant it began, at ${p.at}`).toBeGreaterThan(loopCycle - 1e-6);
        }
        else expect(near(p.at - prev.at, HELD.get(prev.clip)!, 1 / FPS + 1e-9), `${p.clip} after ${prev.clip}`).toBe(true);
        const next = plays[i + 1];
        if (next) expect(near(next.at - p.at, HELD.get(p.clip)!, 1 / FPS + 1e-9), `${p.clip} not played whole`).toBe(true);
      }
      if (prev.reason === 'edge' && p.reason === 'rest') expect(p.loop).toBe(true);
      if (p.loop) { loopSince = p.at; loopCycle = HELD.get(p.clip)!; }
    }
  });

  it('fidgets, walk and flight run only while standing; sitting plays only its own posture fidget', () => {
    const { plays, frames } = run(machine(), 600);
    const postureAt = (t: number) => frames[Math.max(0, Math.round(t * FPS) - 1)]!.posture;
    const standing = new Set(['tail_flick', 'curious_tilt', 'walk_forward', 'stand_to_hover']);
    const kinds = plays.filter((p) => ['fidget', 'walk', 'takeoff'].includes(p.reason));
    expect(kinds.some((p) => p.reason === 'walk') && kinds.some((p) => p.reason === 'takeoff')).toBe(true);
    for (const p of kinds) {
      const where = postureAt(p.at);
      if (standing.has(p.clip)) expect(where, `${p.reason}:${p.clip} at ${p.at}`).toBe('stand');
      else expect([p.clip, where]).toEqual(['sit_scratch', 'sit']);
    }
    expect(plays.some((p) => p.clip === 'sit_scratch')).toBe(true);
  });

  it('a fidget is refused while sitting: none of the standing draw plays in a whole sit', () => {
    const { plays, frames } = run(machine(), 120);
    const sitFrom = frames.find((f) => f.posture === 'sit' && f.mode === 'rest')!.t;
    const out = plays.find((p) => p.reason === 'edge' && p.at > sitFrom)!; // the way out
    expect(out.clip).toBe('sit_to_lie');
    const sitTo = out.at;
    const inSit = plays.filter((p) => p.at > sitFrom && p.at < sitTo - 1e-9);
    expect(inSit.length).toBeGreaterThan(0);
    for (const p of inSit) expect(['sit_scratch', 'sit_idle']).toContain(p.clip);
  });

  it('an alert while lying gets up first through the route (direct lie_to_stand), then cuts in on the stand seam', () => {
    const lying = (f: Frame) => f.posture === 'lie' && f.mode === 'rest' && f.t > 50;
    const { plays, results } = run(machine(), 120, [{ when: lying, kind: 'follow' }]);
    expect(results[0]).toMatchObject({ kind: 'follow', outcome: 'queued' });
    expect(results[0]!.reason).toMatch(/gets up/);
    const after = plays.filter((p) => p.at >= results[0]!.at - 1e-9);
    expect(after.slice(0, 3).map((p) => `${p.reason}:${p.clip}`)).toEqual(['edge:lie_to_stand', 'interrupt:curious_tilt', 'return:stand_idle']);
    expect(after[1]!.atSeam).toBe(true);
    expect(near(after[1]!.at - after[0]!.at, 4, 1 / FPS + 1e-9)).toBe(true);
  });

  it('with lie_to_stand removed, the alert routes lie_to_sit then sit_to_stand; while asleep, sleep_to_lie then up', () => {
    const lying = (f: Frame) => f.posture === 'lie' && f.mode === 'rest' && f.t > 50;
    const a = run(machine(data(), without('lie_to_stand')), 140, [{ when: lying, kind: 'raid' }]);
    const afterA = a.plays.filter((p) => p.at >= a.results[0]!.at - 1e-9);
    expect(afterA.slice(0, 4).map((p) => `${p.reason}:${p.clip}`)).toEqual(['edge:lie_to_sit', 'edge:sit_to_stand', 'interrupt:curious_tilt', 'return:stand_idle']);
    const asleep = (f: Frame) => f.posture === 'sleep' && f.mode === 'rest';
    const b = run(machine(), 200, [{ when: asleep, kind: 'mention' }, { when: (f) => asleep(f) && f.t > 0, kind: 'follow' }]);
    expect(b.results.map((r) => r.outcome)).toEqual(['queued', 'queued']);
    const afterB = b.plays.filter((p) => p.at >= b.results[0]!.at - 1e-9);
    expect(afterB.slice(0, 5).map((p) => `${p.reason}:${p.clip}`)).toEqual(['edge:sleep_to_lie', 'edge:lie_to_stand', 'interrupt:curious_tilt', 'queued:curious_tilt', 'return:stand_idle']);
  });

  it('an alert on the way down turns back at the next posture seam, never stacking edges', () => {
    const goingDown = (f: Frame) => f.mode === 'edge' && f.posture === 'stand';
    const { plays, results } = run(machine(), 120, [{ when: goingDown, kind: 'follow' }]);
    expect(results[0]!.outcome).toBe('queued');
    const after = plays.filter((p) => p.at >= results[0]!.at - 1e-9);
    expect(after.slice(0, 3).map((p) => `${p.reason}:${p.clip}`)).toEqual(['edge:sit_to_stand', 'interrupt:curious_tilt', 'return:stand_idle']);
  });

  it('alerts are preference lists: the first clip the model holds plays (react_chirp once promoted, curious_tilt until then)', () => {
    const today = machine();
    today.start();
    expect(today.interrupt('follow')).toMatchObject({ outcome: 'playing', play: { clip: 'curious_tilt' } });
    const later = machine(data(), new Map([...HELD, ['react_chirp', 3], ['react_attention', 2]]));
    later.start();
    expect(later.interrupt('raid')).toMatchObject({ outcome: 'playing', play: { clip: 'react_chirp' } });
    const later2 = machine(data(), new Map([...HELD, ['react_attention', 2]]));
    later2.start();
    expect(later2.interrupt('mention')).toMatchObject({ outcome: 'playing', play: { clip: 'react_attention' } });
    const none = machine(data(), without('curious_tilt'));
    none.start();
    expect(none.interrupt('follow')).toEqual({ outcome: 'ignored', reason: "the model does not hold 'react_chirp' or 'curious_tilt' yet" });
  });

  it('without a postures block, or with only the home posture usable, the companion lives standing exactly as before', () => {
    const plain = data((c) => { delete (c.behaviour as { postures?: unknown }).postures; });
    const a = run(machine(plain), 300);
    expect(a.plays.some((p) => p.reason === 'edge' || p.reason === 'rest')).toBe(false);
    const m = machine(data(), without('stand_to_sit', 'stand_to_lie'));
    expect(m.posturesUnavailable).toBe("no posture beyond 'stand' is reachable");
    expect(run(m, 300).plays.some((p) => p.reason === 'edge')).toBe(false);
  });
});

// The shipped data (packages/ui/src/avatar/companion/fixtures/legacy-d3/creature.json): postures named as prop.glb holds the clips today.
const shipped = new URL('../../../../../packages/ui/src/avatar/companion/fixtures/legacy-d3/creature.json', import.meta.url);
describe.skipIf(!existsSync(shipped))('the shipped D3 card', () => {
  const d3 = () => JSON.parse(readFileSync(shipped, 'utf8'));
  it('has a valid postures block: stand, sit, lie and sleep all usable, lie → stand direct, alerts on the promoted reactions (curious_tilt without them)', () => {
    const c = d3();
    expect(validateBehaviour(c.behaviour)).toEqual([]);
    const { data: d } = readCompanion(c);
    const held = new Map<string, number>((c.clips as Array<{ name: string }>).map((x) => [x.name, HELD.get(x.name) ?? 4]));
    const { postures: p, notes } = resolvePostures(d!, held);
    // startle_up is promoted; ordinary posture routes still use the full chain.
    expect(held.has('startle_up')).toBe(true);
    expect(notes).toEqual([]);
    for (const from of ['sleep', 'lie']) expect(p!.fastWake.get(from)).toMatchObject({ from, to: 'stand', clip: 'startle_up' });
    expect([...p!.states.keys()].sort()).toEqual(['edge_sit', 'lie', 'perch', 'sit', 'sleep', 'stand']); // the perch card: edge_sit and perch, entered where the place allows
    expect(p!.home).toBe('stand');
    expect(routeBetween(p!, 'lie', 'stand')!.map((e) => e.clip)).toEqual(['lie_to_stand']);
    expect(routeBetween(p!, 'sleep', 'stand')!.map((e) => e.clip)).toEqual(['sleep_to_lie', 'lie_to_stand']);
    // react_chirp and react_attention are promoted (receipts 033, 034): they play; without them, curious_tilt stands in.
    const expected: Record<string, string> = { follow: 'react_chirp', raid: 'react_chirp', sub: 'react_chirp', mention: 'react_attention' };
    const without = new Map([...held].filter(([n]) => n !== 'react_chirp' && n !== 'react_attention'));
    for (const kind of Object.keys(expected)) {
      const r = new CompanionMachine(d!, held, seededRandom(1));
      r.start();
      expect(r.interrupt(kind), kind).toMatchObject({ outcome: 'playing', play: { clip: expected[kind] } });
      const old = new CompanionMachine(d!, without, seededRandom(1));
      old.start();
      expect(old.interrupt(kind), `${kind} without the reactions`).toMatchObject({ outcome: 'playing', play: { clip: 'curious_tilt' } });
    }
    expect(c.behaviour.interrupts.follow).toEqual(['react_chirp', 'curious_tilt']);
    expect(c.behaviour.interrupts.mention).toEqual(['react_attention', 'curious_tilt']);
  });
});
