// Engine card 3, slice 3: flight on the state machine (pure core, headless).
// Fixture timings: stand_to_hover (once take_off) 1.5 s and hover 3.0 s are the clip studio's candidates d3-take-off-back-from-nakama
// and d3-hover-back-from-nakama (measured from the clip studio's D3_rigged_v3.glb: Root rises 0.2697 → 0.7897, a 0.52 u lift);
// fly_forward and hover_to_stand are fixtures. Clip names follow the naming standard (ENGINE_ASSET_CONTRACT §3.2).
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { readCompanion, validateBehaviour, type CompanionData } from '../behaviour.ts';
import { CompanionMachine, seededRandom, type Play } from '../machine.ts';
import { flightLeg, resolveFlight } from './flight.ts';

const FPS = 60;
const LIFT = 0.52;
const CRUISE = 0.6, FLY_CYCLE = 0.5, HOVER = 3, TAKE_OFF = 1.5, LAND = 1.2;
const walk = { clip: 'walk_forward', weight: 3, distance: [0.3, 0.8], bounds: { x: [-0.8, 0.8], z: [-0.25, 0.25] }, forward: '+z', turnDegPerSecond: 90, settleFacing: true, fades: { start: 0.3, stop: 0.3 } };
const flight = {
  clips: { takeOff: 'stand_to_hover', hover: 'hover', land: 'hover_to_stand', fly: 'fly_forward' }, rootBone: 'Root', weight: 3,
  airSeconds: [12, 25], hoverSeconds: [1, 4], legDistance: [0.4, 1.0],
  bounds: { x: [-1, 1], y: [0.3, 1.0], z: [-0.3, 0.3] }, landBounds: { x: [-0.8, 0.8], z: [-0.25, 0.25] },
  climbUnitsPerSecond: 0.15, turnDegPerSecond: 120, settleFacing: true,
  fades: { takeOff: 0.3, hover: 0.4, fly: 0.4, land: 0.3, stand: 0.3 },
};
const behaviour = {
  version: 1, gapSeconds: [8, 20], interruptQueue: 1,
  fidgets: [{ clip: 'curious_tilt', weight: 2 }, { clip: 'look_around', weight: 2 }, { clip: 'stretch_yawn', weight: 1 }],
  fades: { fidget: 0.3, return: 0.3, interrupt: 0.25, interruptReturn: 0.4 },
  interrupts: { follow: 'curious_tilt', raid: 'curious_tilt', mention: 'curious_tilt' },
  walk, flight,
};
const card = { id: 'fixture', baseLoop: 'stand_idle', behaviour, clips: [], speeds: { walk_forward: { groundSpeedUnitsPerSecond: 0.24, strideUnits: 0.16 }, fly_forward: { groundSpeedUnitsPerSecond: CRUISE } } };
const HELD = new Map([['stand_idle', 4], ['curious_tilt', 4], ['look_around', 8], ['stretch_yawn', 4], ['walk_forward', 2 / 3], ['stand_to_hover', TAKE_OFF], ['hover', HOVER], ['fly_forward', FLY_CYCLE], ['hover_to_stand', LAND]]);

type Card = typeof card & { behaviour: Record<string, unknown> & { flight: Record<string, unknown> } };
const data = (edit: (c: Card) => void = () => undefined): CompanionData => {
  const c = structuredClone(card) as Card;
  edit(c);
  return readCompanion(c).data!;
};
/** Mostly flight: no walk and one fidget (never two flights in a row), so every other change is a flight. */
const onlyFlight = (c: Card) => { c.behaviour.fidgets = [{ clip: 'stretch_yawn', weight: 1 }]; delete (c.behaviour as { walk?: unknown }).walk; };
const machine = (d = data(onlyFlight), seed = 7, held = HELD, lift: number | null = LIFT) => new CompanionMachine(d, held, seededRandom(seed), { lift });

const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) < eps;
const whole = (t: number, step: number, eps = 1e-6) => near(t / step, Math.round(t / step), eps / step);
const CLIMB_STEP = (1.5 * flight.climbUnitsPerSecond) / FPS + 1e-9;
const TURN_STEP = (1.5 * flight.turnDegPerSecond * Math.PI) / 180 / FPS + 1e-6;

interface Frame { t: number; x: number; y: number; z: number; heading: number; mode: string; flying: boolean; turning: boolean }
function run(m: CompanionMachine, seconds: number, events: Array<{ at: number; kind: string }> = []) {
  const plays: Play[] = [m.start()];
  const frames: Frame[] = [];
  const results: Array<{ at: number; kind: string; outcome: string; reason?: string }> = [];
  const pending = [...events].sort((a, b) => a.at - b.at);
  for (let f = 0; f < seconds * FPS; f++) {
    plays.push(...m.step(1 / FPS));
    const t = (f + 1) / FPS;
    while (pending.length && pending[0]!.at <= t + 1e-9) {
      const e = pending.shift()!;
      const r = m.interrupt(e.kind);
      results.push({ at: t, kind: e.kind, outcome: r.outcome, ...(r.outcome !== 'playing' ? { reason: r.reason } : {}) });
      if (r.outcome === 'playing') plays.push(r.play);
    }
    const p = m.placement, s = m.state;
    frames.push({ t, x: p.x, y: p.y, z: p.z, heading: p.heading, mode: s.mode, flying: s.flying, turning: s.turning });
  }
  return { plays, frames, results };
}
const frameAt = (frames: Frame[], t: number) => frames.find((f) => f.t >= t - 1e-9)!;
const before = (plays: Play[], p: Play) => plays[plays.indexOf(p) - 1]!;

/** Every hand-over lands on its seam: the rules of the flight states, checked over a whole run. */
function expectSeams(plays: Play[]) {
  for (const p of plays.slice(1)) {
    const prev = before(plays, p);
    expect(p.fade, `${p.reason} ${p.clip} at ${p.at}`).toBeGreaterThan(0);
    if (p.reason === 'takeoff') { expect(prev.loop && prev.clip === 'stand_idle').toBe(true); expect(whole(p.at - prev.at, 4)).toBe(true); }
    if (p.reason === 'hover' && prev.reason === 'takeoff') expect(near(p.at, prev.at + TAKE_OFF)).toBe(true);
    if (p.reason === 'hover' && prev.reason === 'fly') expect(whole(p.at - prev.at, FLY_CYCLE), `fly ran whole cycles, ${p.at - prev.at}`).toBe(true);
    if (p.reason === 'fly' || p.reason === 'land') {
      if (prev.reason === 'takeoff') expect(near(p.at, prev.at + TAKE_OFF)).toBe(true);
      else { expect(prev.reason).toBe('hover'); expect(p.at - prev.at).toBeGreaterThanOrEqual(HOVER - 1e-6); expect(whole(p.at - prev.at, HOVER), `${p.reason} on a hover seam, ${p.at - prev.at}`).toBe(true); }
    }
    if (prev.reason === 'land') { expect(near(p.at, prev.at + LAND)).toBe(true); expect(['return', 'interrupt']).toContain(p.reason); }
  }
}

describe('flight data', () => {
  it('accepts the fixture flight block', () => {
    expect(validateBehaviour(behaviour)).toEqual([]);
    expect(data().behaviour.flight!.clips.fly).toBe('fly_forward');
  });

  it('refuses a bad flight block with every reason', () => {
    const bad = {
      ...flight, clips: { takeOff: 'a', hover: 'a', land: 'b' }, rootBone: '', weight: 0, airSeconds: [5, 2], hoverSeconds: [0, 1], legDistance: 'far',
      bounds: { x: [0.1, 1], y: [-0.1, 1], z: [-0.3, 0.3] }, landBounds: { x: [-2, 2], z: [-0.25, 0.25] },
      climbUnitsPerSecond: 0, turnDegPerSecond: -1, settleFacing: 'yes', fades: { ...flight.fades, land: 0 },
    };
    const errors = validateBehaviour({ ...behaviour, flight: bad });
    for (const word of ['different clip', 'rootBone', 'weight', 'airSeconds', 'hoverSeconds', 'legDistance', 'flight.bounds', 'climbUnitsPerSecond', 'turnDegPerSecond', 'settleFacing', 'hard cut']) {
      expect(errors.join('\n'), word).toContain(word);
    }
    const outside = validateBehaviour({ ...behaviour, flight: { ...flight, landBounds: { x: [-2, 2], z: [-0.25, 0.25] } } });
    expect(outside.join('\n')).toContain('landBounds must lie inside');
    const tight = validateBehaviour({ ...behaviour, flight: { ...flight, landBounds: { x: [-0.5, 0.5], z: [-0.25, 0.25] } } });
    expect(tight.join('\n')).toContain('must contain behaviour.walk.bounds');
  });

  it('a missing flight clip, or an unreadable or out-of-bounds lift, means no flight, with the reason; fidgets carry on', () => {
    const noTakeOff = new Map(HELD); noTakeOff.delete('stand_to_hover');
    expect(machine(data(), 1, noTakeOff).flightUnavailable).toBe("the model does not hold 'stand_to_hover' yet");
    const noLand = new Map(HELD); noLand.delete('hover_to_stand');
    expect(machine(data(), 1, noLand).flightUnavailable).toBe("the model does not hold 'hover_to_stand' yet");
    expect(machine(data(), 1, HELD, null).flightUnavailable).toContain("cannot read how high 'stand_to_hover' lifts 'Root'");
    expect(machine(data(), 1, HELD, 1.4).flightUnavailable).toContain('outside bounds.y');
    expect(machine(data((c) => { delete (c.behaviour as { flight?: unknown }).flight; })).flightUnavailable).toBe('no flight block');
    const grounded = run(machine(data(), 1, noTakeOff), 600).plays;
    expect(grounded.some((p) => p.reason === 'takeoff')).toBe(false);
    expect(grounded.filter((p) => p.reason === 'fidget').length).toBeGreaterThan(5);
  });

  it('without the cruise (no fly clip, no recorded speed, a too-narrow landing area) it still flies, hover only, with the reason', () => {
    const noFly = new Map(HELD); noFly.delete('fly_forward');
    expect(machine(data(), 1, noFly).flightHoverOnly).toBe("the model does not hold 'fly_forward' yet");
    expect(machine(data((c) => { c.speeds = { walk_forward: c.speeds.walk_forward } as typeof c.speeds; })).flightHoverOnly).toContain("no cruise speed for 'fly_forward'");
    expect(machine(data((c) => { delete (c.behaviour as { walk?: unknown }).walk; c.behaviour.flight.landBounds = { x: [-0.1, 0.1], z: [-0.1, 0.1] }; })).flightHoverOnly).toContain('narrower than half a fly leg');
    expect(machine().flightHoverOnly).toBeNull();
    expect(machine().flightUnavailable).toBeNull();
  });
});

describe('flying', () => {
  it('stand → take_off → hover ⇄ fly → land → stand, every hand-over on its seam with its crossfade', () => {
    const { plays } = run(machine(), 240);
    const reasons = plays.map((p) => p.reason);
    expect(reasons.filter((r) => r === 'takeoff').length).toBeGreaterThanOrEqual(3);
    expect(reasons.filter((r) => r === 'fly').length).toBeGreaterThanOrEqual(3);
    expect(reasons.filter((r) => r === 'land').length).toBeGreaterThanOrEqual(3);
    expectSeams(plays);
    for (const p of plays.filter((x) => x.reason === 'takeoff')) expect(p).toMatchObject({ clip: 'stand_to_hover', fade: 0.3, loop: false });
    for (const p of plays.filter((x) => x.reason === 'hover')) expect(p).toMatchObject({ clip: 'hover', fade: 0.4, loop: true });
    for (const p of plays.filter((x) => x.reason === 'fly')) expect(p).toMatchObject({ clip: 'fly_forward', fade: 0.4, loop: true });
    for (const p of plays.filter((x) => x.reason === 'land')) expect(p).toMatchObject({ clip: 'hover_to_stand', fade: 0.3, loop: false });
    for (const p of plays.filter((x) => x.reason === 'return' && before(plays, x).reason === 'land')) expect(p).toMatchObject({ clip: 'stand_idle', fade: 0.3, loop: true });
  });

  it('who owns height: the clips lift off and touch down (engine offset 0); the engine owns every further climb, eased, inside bounds.y', () => {
    const { plays, frames } = run(machine(), 300);
    for (const f of frames) {
      if (f.mode === 'takeoff' || f.mode === 'land' || !f.flying) expect(f.y, `${f.mode} at ${f.t}`).toBeCloseTo(0, 9);
      if (f.mode === 'hover' || f.mode === 'fly') {
        expect(LIFT + f.y).toBeGreaterThanOrEqual(flight.bounds.y[0]! - 1e-9);
        expect(LIFT + f.y).toBeLessThanOrEqual(flight.bounds.y[1]! + 1e-9);
      }
    }
    for (let i = 1; i < frames.length; i++) expect(Math.abs(frames[i]!.y - frames[i - 1]!.y)).toBeLessThanOrEqual(CLIMB_STEP);
    expect(Math.max(...frames.map((f) => f.y)) - Math.min(...frames.map((f) => f.y))).toBeGreaterThan(0.1); // it does climb and descend
    for (const land of plays.filter((p) => p.reason === 'land')) expect(frameAt(frames, land.at).y).toBeCloseTo(0, 9);
  });

  it('flies at the recorded cruise speed, facing its travel, inside the flight bounds, and lands inside the landing area', () => {
    const { plays, frames } = run(machine(), 300);
    let cruising = 0;
    for (let i = 1; i < frames.length; i++) {
      const a = frames[i - 1]!, b = frames[i]!;
      expect(Math.abs(b.x)).toBeLessThanOrEqual(1 + 1e-9);
      expect(Math.abs(b.z)).toBeLessThanOrEqual(0.3 + 1e-9);
      const step = Math.hypot(b.x - a.x, b.z - a.z);
      expect(step).toBeLessThanOrEqual(CRUISE / FPS + 1e-9); // never faster than the cruise
      if (b.mode === 'fly' && a.mode === 'fly' && near(step, CRUISE / FPS, 1e-9)) {
        cruising++;
        expect(Math.cos(Math.atan2(b.x - a.x, b.z - a.z) - b.heading)).toBeGreaterThan(0.9999); // faces its travel
      }
      expect(Math.abs(b.heading - a.heading)).toBeLessThanOrEqual(TURN_STEP); // turns eased, never snapped
    }
    expect(cruising).toBeGreaterThan(FPS * 3); // seconds of full-speed cruise, at exactly the card's speed
    for (const land of plays.filter((p) => p.reason === 'land')) {
      const f = frameAt(frames, land.at + LAND);
      expect(Math.abs(f.x)).toBeLessThanOrEqual(0.8 + 1e-9);
      expect(Math.abs(f.z)).toBeLessThanOrEqual(0.25 + 1e-9);
    }
  });

  it('turns in the air before a leg (eased, on hover), and back to its facing after landing', () => {
    const { plays, frames } = run(machine(), 240);
    const fly = plays.filter((p) => p.reason === 'fly');
    expect(fly.some((p) => frames.some((f) => f.mode === 'hover' && f.turning && f.t < p.at && f.t > before(plays, p).at))).toBe(true);
    for (const p of plays.filter((x) => x.reason === 'return' && before(plays, x).reason === 'land')) {
      const next = plays[plays.indexOf(p) + 1];
      const settled = frames.filter((f) => f.t > p.at + 0.3 + Math.PI / ((flight.turnDegPerSecond * Math.PI) / 180) && f.t < (next?.at ?? Infinity));
      if (settled.length) expect(Math.cos(settled[0]!.heading)).toBeCloseTo(1, 9);
    }
  });

  it('how long it stays up is data: it heads home after airSeconds, at the next decision', () => {
    const { plays } = run(machine(data((c) => { onlyFlight(c); c.behaviour.flight.airSeconds = [6, 6]; c.behaviour.flight.hoverSeconds = [1, 1]; })), 120);
    for (const t of plays.filter((p) => p.reason === 'takeoff')) {
      const land = plays.find((p) => p.reason === 'land' && p.at > t.at);
      if (!land) continue;
      const up = land.at - (t.at + TAKE_OFF);
      expect(up).toBeGreaterThanOrEqual(6 - 1e-6);
      expect(up).toBeLessThan(6 + 25); // a decision, a leg home, a descent and a hover seam, never an open-ended stay
    }
  });

  it('hover only (no fly legs): no cruise, but a glide: it drifts a short way in hover and lands elsewhere in the landing area (ruling §1, 2026-10-16)', () => {
    const noFly = new Map(HELD); noFly.delete('fly_forward');
    const { plays, frames } = run(machine(data(onlyFlight), 7, noFly), 240);
    expect(plays.some((p) => p.reason === 'fly')).toBe(false);
    const lands = plays.filter((p) => p.reason === 'land');
    expect(lands.length).toBeGreaterThanOrEqual(2);
    for (const l of lands) { const f = frameAt(frames, l.at); expect(Math.abs(f.x)).toBeLessThanOrEqual(0.8 + 1e-6); expect(Math.abs(f.z)).toBeLessThanOrEqual(0.25 + 1e-6); }
    expect(frames.some((f) => Math.abs(f.x) > 0.2)).toBe(true); // it moved across
    expect(Math.max(...frames.map((f) => f.y))).toBeGreaterThan(0.1);
    expectSeams(plays);
  });

  it('fidgets and walks play only on the ground; never two flights in a row', () => {
    const { plays, frames } = run(machine(data(), 2026), 600);
    for (const p of plays.filter((x) => x.reason === 'fidget' || x.reason === 'walk')) expect(frameAt(frames, p.at).flying || before(plays, p).reason === 'land').toBe(false);
    const changes = plays.filter((p) => ['fidget', 'walk', 'takeoff'].includes(p.reason));
    for (let i = 1; i < changes.length; i++) if (changes[i]!.reason === 'takeoff') expect(changes[i - 1]!.reason).not.toBe('takeoff');
  });
});

describe('interrupts in flight (the rule: it lands first, then reacts)', () => {
  const firstFly = () => run(machine(), 120).plays.find((p) => p.reason === 'fly')!;

  it('mid-cruise: queued; the leg stops at its next cycle seam, it flies home, lands, and the reaction cuts in on the land seam', () => {
    const probe = firstFly();
    const at = probe.at + FLY_CYCLE * 0.3;
    const { plays, frames, results } = run(machine(), 120, [{ at, kind: 'follow' }]);
    expect(results[0]).toMatchObject({ outcome: 'queued' });
    expect(results[0]!.reason).toContain('once it has landed');
    const hover = plays.find((p) => p.reason === 'hover' && p.at > at)!;
    expect(near(hover.at, probe.at + FLY_CYCLE)).toBe(true); // the cruise stopped on its next cycle seam
    const land = plays.find((p) => p.reason === 'land' && p.at > at)!;
    const cut = plays[plays.indexOf(land) + 1]!;
    expect(cut).toMatchObject({ reason: 'interrupt', clip: 'curious_tilt', atSeam: true, fade: 0.25 });
    expect(near(cut.at, land.at + LAND)).toBe(true);
    expect(plays.filter((p) => p.at > at && p.at < land.at).every((p) => p.reason === 'hover' || p.reason === 'fly')).toBe(true);
    expect(plays[plays.indexOf(cut) + 1]).toMatchObject({ reason: 'return', clip: 'stand_idle' });
    const f = frameAt(frames, land.at);
    expect(f.y).toBeCloseTo(0, 9);
    expect(Math.abs(f.x) <= 0.8 + 1e-9 && Math.abs(f.z) <= 0.25 + 1e-9).toBe(true);
    console.log(`[companion-flight-interrupt] follow at ${at.toFixed(2)} s mid-cruise -> landed at ${land.at.toFixed(2)} s, reaction at ${cut.at.toFixed(2)} s (${(cut.at - at).toFixed(2)} s later)`);
  });

  it('a second interrupt queues and plays after the first (the same-clip ruling: twice), a third drops', () => {
    const probe = firstFly();
    const at = probe.at + 0.1;
    const { plays, results } = run(machine(), 120, [{ at, kind: 'follow' }, { at: at + 0.2, kind: 'mention' }, { at: at + 0.4, kind: 'raid' }]);
    expect(results.map((r) => r.outcome)).toEqual(['queued', 'queued', 'dropped']);
    const land = plays.find((p) => p.reason === 'land' && p.at > at)!;
    expect(plays.slice(plays.indexOf(land) + 1, plays.indexOf(land) + 4).map((p) => `${p.reason}:${p.clip}`))
      .toEqual(['interrupt:curious_tilt', 'queued:curious_tilt', 'return:stand_idle']);
  });

  it('during take_off: it lands straight from take_off\'s last seam, then reacts', () => {
    const probe = run(machine(), 60).plays.find((p) => p.reason === 'takeoff')!;
    const { plays } = run(machine(), 60, [{ at: probe.at + 0.5, kind: 'follow' }]);
    const t = plays.find((p) => p.reason === 'takeoff')!;
    expect(plays[plays.indexOf(t) + 1]).toMatchObject({ reason: 'land', at: expect.closeTo(t.at + TAKE_OFF, 6) });
    expect(plays[plays.indexOf(t) + 2]).toMatchObject({ reason: 'interrupt', clip: 'curious_tilt', atSeam: true });
  });

  it('during land: the landing finishes, then the reaction cuts in on its seam', () => {
    const probe = run(machine(), 120).plays.find((p) => p.reason === 'land')!;
    const { plays } = run(machine(), 120, [{ at: probe.at + 0.3, kind: 'follow' }]);
    const land = plays.find((p) => p.reason === 'land')!;
    expect(plays[plays.indexOf(land) + 1]).toMatchObject({ reason: 'interrupt', at: expect.closeTo(land.at + LAND, 6) });
  });
});

describe('a directive in flight (a script\'s posture hold: the five reds)', () => {
  /** Up to the first hover after a take-off, then `act`, then 60 s more; the plays after the act. */
  const after = (act: (m: CompanionMachine) => void) => {
    const m = machine();
    const plays: Play[] = [m.start()];
    let f = 0;
    for (; f < 120 * FPS && !plays.some((p) => p.reason === 'hover'); f++) plays.push(...m.step(1 / FPS));
    const at = f / FPS;
    act(m);
    for (let g = 0; g < 60 * FPS; g++) plays.push(...m.step(1 / FPS));
    return { at, plays: plays.filter((p) => p.at >= at) };
  };

  it('headHome(now): no leg first, it lands at the next hover seam; the waiting directive starts on the land\'s last seam', () => {
    const { at, plays } = after((m) => { m.direct({ kind: 'clip', clip: 'curious_tilt' }); m.headHome(true); });
    const land = plays.find((p) => p.reason === 'land')!;
    expect(land.at).toBeLessThanOrEqual(at + HOVER + 1e-6);
    expect(plays.filter((p) => p.at < land.at).every((p) => p.reason === 'hover')).toBe(true); // no fly leg, no drift
    expect(plays[plays.indexOf(land) + 1]).toMatchObject({ reason: 'fidget', clip: 'curious_tilt', atSeam: true, at: expect.closeTo(land.at + LAND, 6) });
  });

  it('without it the flight keeps its air time and its leg; the directive still starts on the land\'s last seam, never a base loop later', () => {
    const { plays } = after((m) => m.direct({ kind: 'clip', clip: 'curious_tilt' }));
    const land = plays.find((p) => p.reason === 'land')!;
    expect(plays.some((p) => p.reason === 'fly' && p.at < land.at)).toBe(true);
    expect(plays[plays.indexOf(land) + 1]).toMatchObject({ reason: 'fidget', clip: 'curious_tilt', at: expect.closeTo(land.at + LAND, 6) });
  });
});

describe('HEADLESS slice 3: 10 seeded minutes', () => {
  it('take-offs, flights inside bounds, landings, walks and fidgets on the ground, no hard cut, and an interrupt in the air', () => {
    const SEED = 2026;
    const probe = run(machine(data(), SEED), 600);
    const fly2 = probe.plays.filter((p) => p.reason === 'fly')[1]!;
    const cutAt = fly2.at + FLY_CYCLE * 0.5;
    const { plays, frames, results } = run(machine(data(), SEED), 600, [{ at: cutAt, kind: 'follow' }]);
    const count = (r: string) => plays.filter((p) => p.reason === r).length;
    const air = frames.filter((f) => f.flying);
    const maxX = Math.max(...frames.map((f) => Math.abs(f.x))), maxZ = Math.max(...frames.map((f) => Math.abs(f.z)));
    const alt = air.filter((f) => f.mode === 'hover' || f.mode === 'fly').map((f) => LIFT + f.y);
    const line = plays.map((p) => {
      const f = frames.find((x) => x.t >= p.at - 1e-9);
      return `${p.at.toFixed(2)}s ${p.reason}:${p.clip}${p.fade ? ` fade ${p.fade}` : ''}${p.atSeam ? '' : ' CUT-IN'}${f ? ` @ (${f.x.toFixed(2)}, ${f.z.toFixed(2)}) engine y+${f.y.toFixed(2)} ${(f.heading * 180 / Math.PI).toFixed(0)}deg` : ''}`;
    });
    console.log(`[companion-headless-slice3] seed ${SEED}, 600 s at ${FPS} fps: ${count('takeoff')} take-offs, ${count('fly')} fly legs, ${count('land')} landings, ${count('walk')} walks, ${count('fidget')} fidgets; ${(air.length / FPS).toFixed(0)} s in the air; |x| <= ${maxX.toFixed(3)}, |z| <= ${maxZ.toFixed(3)}, altitude ${Math.min(...alt).toFixed(3)}..${Math.max(...alt).toFixed(3)}; follow at ${cutAt.toFixed(2)}s (mid-cruise) -> ${results[0]!.outcome}\n${line.join('\n')}`);

    expect(count('takeoff')).toBeGreaterThanOrEqual(4);
    expect(count('land')).toBe(count('takeoff'));
    expect(count('fly')).toBeGreaterThanOrEqual(8);
    expect(count('walk')).toBeGreaterThanOrEqual(3);
    expect(count('fidget')).toBeGreaterThanOrEqual(5); // the fixture spends about a third of its time in the air
    expect(maxX).toBeLessThanOrEqual(1 + 1e-9);
    expect(maxZ).toBeLessThanOrEqual(0.3 + 1e-9);
    expect(Math.min(...alt)).toBeGreaterThanOrEqual(flight.bounds.y[0]! - 1e-9);
    expect(Math.max(...alt)).toBeLessThanOrEqual(flight.bounds.y[1]! + 1e-9);
    // No hard cut: every change crossfades; only an interrupt cutting into a standing clip is off a seam.
    for (const p of plays.slice(1)) if (!p.atSeam) expect(p.reason).toBe('interrupt');
    expectSeams(plays);
    // No teleport, no snapped turn, no jump in altitude.
    for (let i = 1; i < frames.length; i++) {
      const a = frames[i - 1]!, b = frames[i]!;
      expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeLessThanOrEqual(CRUISE / FPS + 1e-9);
      expect(Math.abs(b.y - a.y)).toBeLessThanOrEqual(CLIMB_STEP);
      expect(Math.abs(b.heading - a.heading)).toBeLessThanOrEqual(TURN_STEP);
    }
    // The interrupt in the air: queued, the cruise stops on its seam, it lands, then the reaction cuts in on the land seam.
    expect(results).toEqual([{ at: expect.any(Number), kind: 'follow', outcome: 'queued', reason: expect.stringContaining('once it has landed') }]);
    const land = plays.find((p) => p.reason === 'land' && p.at > cutAt)!;
    expect(plays[plays.indexOf(land) + 1]).toMatchObject({ reason: 'interrupt', clip: 'curious_tilt', atSeam: true });
  });
});

const shipped = new URL('../../../../../../packages/ui/src/avatar/companion/fixtures/legacy-d3/creature.json', import.meta.url);
describe.skipIf(!existsSync(shipped))('the shipped D3 card', () => {
  const d3 = () => JSON.parse(readFileSync(shipped, 'utf8'));
  it('names its flight clips to the naming standard: states plain, transitions <from>_to_<to>', () => {
    expect(d3().behaviour.flight.clips).toEqual({
      takeOff: 'stand_to_hover', hover: 'hover', land: 'hover_to_stand', fly: 'fly_forward', hoverToFly: 'hover_to_fly', flyToHover: 'fly_to_hover',
    });
  });

  it('has a valid flight block; it stays on the ground until stand_to_hover, hover and hover_to_stand are promoted, then flies hover only until fly_forward has a cruise speed', () => {
    const card = d3();
    expect(validateBehaviour(card.behaviour)).toEqual([]);
    const { data: d } = readCompanion(card);
    const c = d!.behaviour.flight!.clips;
    const held = new Map<string, number>((card.clips as Array<{ name: string }>).map((x) => [x.name, 4]));
    const today = new CompanionMachine(d!, held, seededRandom(1), { lift: null });
    if (!held.has(c.takeOff)) expect(today.flightUnavailable).toBe(`the model does not hold '${c.takeOff}' yet`);
    // Tonight's promote: the four approved flight clips, no fly_forward. Hover only, and the two edges do not play.
    const tonight = new Map([...[...held].filter(([n]) => n !== c.fly), [c.takeOff, 1.5], [c.hover, 3], [c.land, 1.2], [c.hoverToFly!, 3], [c.flyToHover!, 3]]);
    const t = new CompanionMachine(d!, tonight, seededRandom(1), { lift: LIFT });
    expect(t.flightUnavailable).toBeNull();
    expect(t.flightHoverOnly).toBe("the model does not hold 'fly_forward' yet");
    const later = new CompanionMachine(d!, new Map([...tonight, ['fly_forward', 0.5]]), seededRandom(1), { lift: LIFT });
    expect(later.flightUnavailable).toBeNull();
    // Until Promote writes the cruise speed, flight is hover only (it still lifts, climbs, descends and lands).
    if (!d!.speeds.fly_forward) expect(later.flightHoverOnly).toBe("creature.json has no cruise speed for 'fly_forward' (speeds.fly_forward.groundSpeedUnitsPerSecond)");
    // With its cruise speed (Promote 030) and this fixture's 0.5 s cruise: the 3 s edges do not fit D3's 0.8 u landing area
    // (homing flies across the stage, so the room is its width), a crossfaded leg does (E1): legs, with crossfades.
    else {
      expect(later.flightHoverOnly).toBeNull();
      expect(later.flightSummary).toMatch(/crossfades: a leg with/);
    }
  });

  // Flight names, item 4 (measured, no fix): the r2 candidates (fly_forward 0.6 u/s on a 4 s cycle, both edges
  // 3 s) against D3's box. One leg is at least one whole cycle plus both edges; homing must land inside landBounds.
  it('r2 measure: a one-cycle leg is 4.2 u (2.4 u without the edges), so the D3 card’s 0.8 u landing area (its width: homing flies across) falls back to hover only', () => {
    const card = d3();
    card.speeds = { ...card.speeds, fly_forward: { groundSpeedUnitsPerSecond: 0.6 } };
    const { data: d } = readCompanion(card);
    const c = d!.behaviour.flight!.clips;
    const r2 = new Map([[c.takeOff, 1.5], [c.hover, 3], [c.land, 1.2], ['fly_forward', 4], [c.hoverToFly!, 3], [c.flyToHover!, 3]]);
    const withEdges = resolveFlight(d!, r2, LIFT).flight!;
    // Edges too long, and a crossfaded leg too (E1): hover only, the reason naming the crossfaded leg, the shortest it could fly.
    expect(withEdges.hoverOnly).toMatch(/^the landing area \(0\.800 u around the anchor\) is narrower than half a fly leg \(1\.\d{3} u\)$/);
    const noEdges = resolveFlight(d!, new Map([...r2].filter(([k]) => k !== c.hoverToFly && k !== c.flyToHover)), LIFT).flight!;
    expect(noEdges.hoverOnly).toBe(withEdges.hoverOnly);
    // What fits: the shortest leg must be <= 2 x the landing room (0.5 u). Edges equal, a leg is speed x (edge + cycle).
    const fits = (speed: number, cycle: number, edge: number) => {
      const card2 = d3(); card2.speeds = { ...card2.speeds, fly_forward: { groundSpeedUnitsPerSecond: speed } };
      const dd = readCompanion(card2).data!;
      const r = resolveFlight(dd, new Map([[c.takeOff, 1.5], [c.hover, 3], [c.land, 1.2], ['fly_forward', cycle], [c.hoverToFly!, edge], [c.flyToHover!, edge]]), LIFT).flight!;
      return r.hoverOnly === null ? flightLeg(r).distance(1) : null;
    };
    expect(fits(0.6, 4, 3)).toBeNull();
    expect(fits(0.071, 4, 3)).toBeCloseTo(0.497, 3); // speed alone: 8.4x slower, below the walk's 0.243 u/s
    expect(fits(0.6, 0.5, 0.33)).toBeCloseTo(0.498, 3); // a one-beat 0.5 s cycle and 0.33 s edges at full speed
    // A one-beat cycle with the 3 s edges is 2.4 u (the edges carry 1.8 u of it): too long, so it flies crossfaded legs
    // instead (E1): 0.6 x (1 - 0.4/2 + 1.2/2) = 0.84 u, the card's 1.2 s arrival included.
    expect(fits(0.6, 1, 3)).toBeCloseTo(0.84, 3);
  });
});

// The flight edges: hover_to_fly / fly_to_hover play between hover and the cruise when the
// model holds them; a crossfade (the slice 3 behaviour, unchanged) when it does not.
describe('hover ⇄ fly edges', () => {
  const IN = 0.4, OUT = 0.5;
  // A leg now holds both edges, so its shortest homing leg is longer: the landing area must hold half of it (resolveFlight).
  const withEdges = (c: Card) => {
    onlyFlight(c);
    Object.assign(c.behaviour.flight.clips as object, { hoverToFly: 'hover_to_fly', flyToHover: 'fly_to_hover' });
    c.behaviour.flight.landBounds = { x: [-0.8, 0.8], z: [-0.3, 0.3] };
  };
  const held = (edges: string[]) => new Map([...HELD, ...edges.map((e) => [e, e === 'hover_to_fly' ? IN : OUT] as [string, number])]);

  it('with both held: hover → hover_to_fly → fly_forward (whole cycles) → fly_to_hover → hover, each on its seam; the travel ramps over the edges', () => {
    const m = new CompanionMachine(data(withEdges), held(['hover_to_fly', 'fly_to_hover']), seededRandom(7), { lift: LIFT });
    const { plays, frames } = run(m, 240);
    const ins = plays.filter((p) => p.reason === 'flyIn');
    expect(ins.length).toBeGreaterThanOrEqual(3);
    for (const p of ins) {
      expect(p).toMatchObject({ clip: 'hover_to_fly', loop: false, fade: 0.4, atSeam: true });
      expect(before(plays, p).reason).toBe('hover');
      const fly = plays[plays.indexOf(p) + 1]!, out = plays[plays.indexOf(p) + 2]!, hover = plays[plays.indexOf(p) + 3]!;
      expect(fly).toMatchObject({ reason: 'fly', clip: 'fly_forward', loop: true });
      expect(fly.at - p.at).toBeCloseTo(IN, 9);
      expect(out).toMatchObject({ reason: 'flyOut', clip: 'fly_to_hover', loop: false, fade: 0.4 });
      expect(whole(out.at - fly.at, FLY_CYCLE), 'whole cruise cycles').toBe(true);
      expect(hover).toMatchObject({ reason: 'hover', clip: 'hover' });
      expect(hover.at - out.at).toBeCloseTo(OUT, 9);
      // Speed: from rest at the edge's start, the full cruise by its end, the cruise speed between, back to rest after the out-edge.
      const speed = (t: number) => { const a = frameAt(frames, t), b = frameAt(frames, t + 1 / FPS); return Math.hypot(b.x - a.x, b.z - a.z) * FPS; };
      expect(speed(p.at)).toBeLessThan(CRUISE * 0.05);
      expect(speed(fly.at + 0.1)).toBeCloseTo(CRUISE, 3);
      expect(speed(hover.at + 0.05)).toBe(0);
    }
    expect(plays.some((p) => p.reason === 'fly' && before(plays, p).reason === 'hover')).toBe(false); // never straight from hover
    const maxX = Math.max(...frames.map((f) => Math.abs(f.x))), maxZ = Math.max(...frames.map((f) => Math.abs(f.z)));
    expect(maxX).toBeLessThanOrEqual(1 + 1e-9);
    expect(maxZ).toBeLessThanOrEqual(0.3 + 1e-9);
    expect(plays.filter((p) => p.reason === 'land').length).toBeGreaterThanOrEqual(plays.filter((p) => p.reason === 'takeoff').length - 1); // the run may end in the air
  });

  it('with only one held: that edge plays, the other side is the crossfade; an interrupt mid-cruise still lands, then reacts', () => {
    const m = new CompanionMachine(data(withEdges), held(['hover_to_fly']), seededRandom(7), { lift: LIFT });
    const probe = run(m, 120).plays;
    const fly = probe.find((p) => p.reason === 'fly')!;
    expect(before(probe, fly).reason).toBe('flyIn');
    expect(probe[probe.indexOf(fly) + 1]).toMatchObject({ reason: 'hover', fade: 0.4 }); // no fly_to_hover: the crossfade
    expect(probe.some((p) => p.reason === 'flyOut')).toBe(false);
    const cut = fly.at + FLY_CYCLE * 0.5;
    const { plays, results } = run(new CompanionMachine(data(withEdges), held(['hover_to_fly']), seededRandom(7), { lift: LIFT }), 120, [{ at: cut, kind: 'follow' }]);
    expect(results[0]!.outcome).toBe('queued');
    const back = plays.find((p) => p.reason === 'hover' && p.at > cut)!;
    expect(whole(back.at - fly.at, FLY_CYCLE)).toBe(true);
    expect(back.at - fly.at).toBeCloseTo(FLY_CYCLE, 9); // the cruise stopped on its next seam
    const land = plays.find((p) => p.reason === 'land' && p.at > cut)!;
    expect(plays[plays.indexOf(land) + 1]).toMatchObject({ reason: 'interrupt', clip: 'curious_tilt', atSeam: true });
  });
});

describe('hover ⇄ fly edges need room', () => {
  it('edges too long for the landing area: crossfaded legs instead, the reason said (never a leg that cannot get home; E1)', () => {
    const m = new CompanionMachine(data((c) => { onlyFlight(c); Object.assign(c.behaviour.flight.clips as object, { hoverToFly: 'hover_to_fly', flyToHover: 'fly_to_hover' }); }),
      // Long edges: one leg is 0.6 x (2.5 + 0.5 - 1.25 + 1.3) = 1.83 u, so homing needs 0.915 u of the 0.8 u landing width.
      new Map([...HELD, ['hover_to_fly', 2.5], ['fly_to_hover', 2.6]]), seededRandom(7), { lift: LIFT });
    expect(m.flightHoverOnly).toBeNull();
    expect(m.flightSummary).toMatch(/crossfades: a leg with 'hover_to_fly' and 'fly_to_hover' would not fit \(the landing area \(0\.800 u around the anchor\) is narrower than half a fly leg/);
  });
});
