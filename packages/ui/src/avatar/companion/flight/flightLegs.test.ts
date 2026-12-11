// Flight that travels (phase C part 2, E1; round 1 findings H-F7, L-F8, H-F6, L-F7, D item 3):
// - when the authored edge clips make one leg too long for the stage, the flight flies crossfaded legs before it gives
//   up to hover only (on the savanna at 240 px the edges made a leg 4.2 u; a crossfaded leg is the cruise cycle);
// - a leg and a navigator drift arrive with a decelerating approach (`arriveSeconds`), never a 0.4 s stop;
// - a glide (a hover-only flight) turns while it climbs, not one hover seam after another;
// - `flightSummary` says what the stage allows (legs and their length, or hover only and why), for the actor's line;
// - the hover loop varies inside its tolerances row (speed drawn each seam and eased, amplitude on entry), no new clip.
import { describe, it, expect } from 'vitest';
import { readCompanion, validateBehaviour, type CompanionData } from '../behaviour.ts';
import { CompanionMachine, seededRandom } from '../machine.ts';
import { flightLeg, resolveFlight } from './flight.ts';
import { variationFrom } from '../package/variation.ts';

const FPS = 60;
const LIFT = 0.52;
const CRUISE = 0.6, FLY_CYCLE = 2, HOVER = 3, TAKE_OFF = 1.5, LAND = 1.2, EDGE = 4; // a 3.6 u leg with the edges
const flight = {
  clips: { takeOff: 'stand_to_hover', hover: 'hover', land: 'hover_to_stand', fly: 'fly_forward', hoverToFly: 'hover_to_fly', flyToHover: 'fly_to_hover' },
  rootBone: 'Root', weight: 3, airSeconds: [12, 25], hoverSeconds: [1, 2], legDistance: [0.4, 1.0],
  bounds: { x: [-1.46, 1.46], y: [0.3, 1.3], z: [-0.8, 0.5] }, landBounds: { x: [-1.46, 1.46], z: [-0.8, 0.5] },
  climbUnitsPerSecond: 0.15, turnDegPerSecond: 120, settleFacing: true, arriveSeconds: 1.2,
  fades: { takeOff: 0.3, hover: 0.4, fly: 0.4, land: 0.3, stand: 0.3 },
};
const behaviour = {
  version: 1, gapSeconds: [8, 20], interruptQueue: 1,
  fidgets: [{ clip: 'stretch_yawn', weight: 1 }],
  fades: { fidget: 0.3, return: 0.3, interrupt: 0.25, interruptReturn: 0.4 },
  interrupts: { follow: 'stretch_yawn' },
  flight,
};
const card = { id: 'fixture', baseLoop: 'stand_idle', behaviour, clips: [], speeds: { fly_forward: { groundSpeedUnitsPerSecond: CRUISE } } };
const HELD = new Map([['stand_idle', 4], ['stretch_yawn', 4], ['stand_to_hover', TAKE_OFF], ['hover', HOVER], ['fly_forward', FLY_CYCLE], ['hover_to_stand', LAND], ['hover_to_fly', EDGE], ['fly_to_hover', EDGE]]);
type Card = typeof card & { behaviour: Record<string, unknown> & { flight: Record<string, unknown> } };
const data = (edit: (c: Card) => void = () => undefined): CompanionData => {
  const c = structuredClone(card) as Card;
  edit(c);
  return readCompanion(c).data!;
};

describe('legs that fit the stage', () => {
  it('edges too long for the landing area: crossfaded legs instead (cruise kept, the reason said), not hover only', () => {
    const r = resolveFlight(data(), HELD, LIFT);
    expect(r.flight!.hoverOnly).toBeNull();
    expect(r.flight!.cruise).toMatchObject({ clip: 'fly_forward', speed: CRUISE, cycle: FLY_CYCLE });
    expect(r.flight!.edges).toEqual({ in: null, out: null });
    expect(r.flight!.edgesSkipped).toMatch(/hover_to_fly.*fly_to_hover|edge/);
  });

  it('edges that fit are kept (nothing skipped)', () => {
    const r = resolveFlight(data(), new Map([...HELD, ['hover_to_fly', 0.5], ['fly_to_hover', 0.5]]), LIFT);
    expect(r.flight!.edges.in?.clip).toBe('hover_to_fly');
    expect(r.flight!.edgesSkipped).toBeNull();
  });

  it('even a crossfaded leg too long: hover only, with the reason, as before', () => {
    const narrow = data((c) => { c.behaviour.flight.landBounds = { x: [-0.3, 0.3], z: [-0.25, 0.25] }; c.behaviour.flight.bounds = { x: [-0.5, 0.5], y: [0.3, 1.3], z: [-0.3, 0.3] }; });
    const r = resolveFlight(narrow, HELD, LIFT);
    expect(r.flight!.cruise).toBeNull();
    expect(r.flight!.hoverOnly).toMatch(/landing area/);
  });
});

describe('a decelerating arrival', () => {
  it('arriveSeconds is a positive number of seconds (optional; the hover fade without it)', () => {
    expect(validateBehaviour({ ...behaviour, flight: { ...flight, arriveSeconds: 0 } }).join()).toMatch(/arriveSeconds/);
    expect(validateBehaviour({ ...behaviour, flight: { ...flight, arriveSeconds: 9 } }).join()).toMatch(/arriveSeconds/);
    const { arriveSeconds: _a, ...without } = flight;
    expect(validateBehaviour({ ...behaviour, flight: without })).toEqual([]);
  });

  it('a crossfaded leg ramps its speed out over arriveSeconds', () => {
    const f = resolveFlight(data(), HELD, LIFT).flight!;
    expect(flightLeg(f).rampOut).toBe(1.2);
    const plain = resolveFlight(data((c) => { delete (c.behaviour.flight as { arriveSeconds?: number }).arriveSeconds; }), HELD, LIFT).flight!;
    expect(flightLeg(plain).rampOut).toBe(0.4);
  });

  it('a leg flown: it travels a real distance and slows smoothly to the hover (no stop sharper than the arrival)', () => {
    const m = new CompanionMachine(data(), HELD, seededRandom(11), { lift: LIFT });
    m.start();
    const xs: Array<{ x: number; z: number; mode: string }> = [];
    for (let f = 0; f < 120 * FPS; f++) { m.step(1 / FPS); const p = m.placement; xs.push({ x: p.x, z: p.z, mode: m.state.mode }); }
    // Find a fly stretch and the hover after it.
    const i0 = xs.findIndex((s) => s.mode === 'fly');
    expect(i0).toBeGreaterThan(0);
    let i1 = i0; while (xs[i1]!.mode === 'fly') i1++;
    const v = (i: number) => Math.hypot(xs[i]!.x - xs[i - 1]!.x, xs[i]!.z - xs[i - 1]!.z) * FPS;
    const travelled = Math.hypot(xs[i1]!.x - xs[i0]!.x, xs[i1]!.z - xs[i0]!.z);
    expect(travelled).toBeGreaterThanOrEqual(1.0); // a cruise cycle or more
    // After the cruise, the speed falls off over the arrival, a little each frame (never more than the ramp allows).
    const maxDrop = CRUISE / (1.2 * FPS) + 1e-6;
    for (let i = i1; i < i1 + 1.2 * FPS; i++) expect(v(i - 1) - v(i)).toBeLessThanOrEqual(maxDrop);
  });
});

describe('a glide (hover only) that does not wait seam after seam', () => {
  const hoverOnly = () => data((c) => { delete (c.behaviour.flight.clips as { fly?: string }).fly; });
  // Round 9 (the banked curve): a big turn toward the glide is no longer made in the climb but WITH the glide (it travels
  // as it turns). The property this pin keeps: the turn never stands alone, seam after seam. It overlaps the climb or
  // the travel, and at most the lead-in's few frames turn with neither.
  it('it turns toward the glide while it climbs or while it travels, never alone; its drift ends on the arrival ramp', () => {
    const m = new CompanionMachine(hoverOnly(), HELD, seededRandom(4), { lift: LIFT });
    m.start();
    let both = 0, alone = 0, drift = 0;
    let prev = m.placement, prevY = 0;
    const speeds: number[] = [];
    for (let f = 0; f < 120 * FPS; f++) {
      m.step(1 / FPS);
      const p = m.placement, climbing = Math.abs(p.y - prevY) > 1e-7;
      const v = Math.hypot(p.x - prev.x, p.z - prev.z) * FPS;
      if (m.state.turning && m.state.flying && (climbing || v > 1e-6)) both++;
      else if (m.state.turning && m.state.flying && m.state.mode === 'hover') alone++;
      if (m.state.mode === 'hover' && v > 1e-6) { drift++; speeds.push(v); } else if (speeds.length) speeds.push(0);
      prev = p; prevY = p.y;
    }
    expect(drift).toBeGreaterThan(0);
    expect(both).toBeGreaterThan(0);
    expect(alone, `${alone} hover frames turned in place, ${both} with a climb or travel`).toBeLessThanOrEqual(0.1 * both);
  });
});

describe('what the stage allows, said', () => {
  it('flightSummary: legs, their length and the landing room; hover only and why; off and why', () => {
    const legs = new CompanionMachine(data(), HELD, seededRandom(1), { lift: LIFT });
    expect(legs.flightSummary).toMatch(/^legs of \d+\.\d+ u per cruise cycle .*landing x \[-1\.46, 1\.46\]/);
    expect(legs.flightSummary).toMatch(/crossfades/);
    const narrow = new CompanionMachine(data((c) => { c.behaviour.flight.landBounds = { x: [-0.3, 0.3], z: [-0.25, 0.25] }; c.behaviour.flight.bounds = { x: [-0.5, 0.5], y: [0.3, 1.3], z: [-0.3, 0.3] }; }), HELD, seededRandom(1), { lift: LIFT });
    expect(narrow.flightSummary).toMatch(/^hover only: /);
    const none = new CompanionMachine(data(), HELD, seededRandom(1), { lift: null });
    expect(none.flightSummary).toMatch(/^off: /);
    none.setBounds({ walk: null, flight: null });
    expect(none.flightSummary).toBe('off: the stage has no room to fly');
  });
});

describe('hover variety inside its tolerances row', () => {
  const tolerances = { version: 1, companion: 'fixture', clips: { hover: { kind: 'loop', speed: [0.8, 1.25], amplitude: [0.85, 1] } } };
  it('each hover seam draws a speed inside the row (eased), each hover entry an amplitude; no row: 1 and 1', () => {
    const m = new CompanionMachine(data(), HELD, seededRandom(9), { lift: LIFT, variation: variationFrom(tolerances)! });
    m.start();
    const rates = new Set<string>();
    for (let f = 0; f < 240 * FPS; f++) {
      m.step(1 / FPS);
      if (m.state.mode === 'hover') {
        const r = m.hoverRateNow;
        expect(r).toBeGreaterThanOrEqual(0.8 - 1e-9);
        expect(r).toBeLessThanOrEqual(1.25 + 1e-9);
        rates.add(r.toFixed(3));
        const a = m.drawnFor('hover').amplitude;
        expect(a).toBeGreaterThanOrEqual(0.85 - 1e-9);
        expect(a).toBeLessThanOrEqual(1 + 1e-9);
      }
    }
    expect(rates.size).toBeGreaterThan(3);
    const plain = new CompanionMachine(data(), HELD, seededRandom(9), { lift: LIFT });
    plain.start();
    for (let f = 0; f < 120 * FPS; f++) { plain.step(1 / FPS); expect(plain.hoverRateNow).toBe(1); }
  });
});

describe('never a treadmill: no leg fits from here, it drifts', () => {
  // The real cruise: a 4 s cycle at 0.6 u/s with the 1.2 s arrival is a 2.64 u leg: it fits the stage (half of it, 1.32 u,
  // inside the 1.46 u landing room) but rarely from where it took off. Then it drifts in the hover instead of hanging.
  const long = () => data((c) => { delete (c.behaviour.flight.clips as { hoverToFly?: string }).hoverToFly; delete (c.behaviour.flight.clips as { flyToHover?: string }).flyToHover; });
  const held = new Map([...HELD, ['fly_forward', 4]]);
  it('each flight travels at least the shortest leg distance, and its hovers in place stay short', () => {
    const m = new CompanionMachine(long(), held, seededRandom(6), { lift: LIFT });
    m.start();
    let flights = 0, path = 0, still = 0, longestStill = 0;
    const paths: number[] = [];
    let prev = m.placement, wasFlying = false;
    for (let f = 0; f < 300 * FPS; f++) {
      m.step(1 / FPS);
      const p = m.placement, flying = m.state.flying;
      if (flying && !wasFlying) { flights++; path = 0; }
      if (flying) {
        const d = Math.hypot(p.x - prev.x, p.z - prev.z);
        path += d;
        // In place: no motion at all (round 10 re-seat: a come-down after a drift that climbed is a descent, not a hover in
        // place; the measure was horizontal only, and a seed whose drift climbs high read its descent as a hang).
        const level = Math.abs(p.y - prev.y) < 1e-6;
        if (m.state.mode === 'hover' && d < 1e-6 && level && !m.state.turning) { still++; longestStill = Math.max(longestStill, still); } else still = 0;
      }
      if (!flying && wasFlying) paths.push(path);
      prev = p; wasFlying = flying;
    }
    expect(flights).toBeGreaterThan(0);
    expect(paths.length).toBeGreaterThan(0);
    for (const d of paths) expect(d).toBeGreaterThanOrEqual(flight.legDistance[0]!);
    expect(longestStill / FPS).toBeLessThanOrEqual(flight.hoverSeconds[1]! + HOVER + 0.1); // a dwell and a seam at most
  });
});

describe('a flight goes somewhere before it lands', () => {
  it('with an air time shorter than the take-off, it still travels once (a leg or a drift) before it comes down', () => {
    const m = new CompanionMachine(data(), HELD, seededRandom(2), { lift: LIFT });
    m.setTempo({ airSeconds: [0.2, 0.5], flightWeight: 5 });
    m.start();
    const paths: number[] = [];
    let path = 0, prev = m.placement, wasFlying = false;
    for (let f = 0; f < 300 * FPS; f++) {
      m.step(1 / FPS);
      const p = m.placement, flying = m.state.flying;
      if (flying && !wasFlying) path = 0;
      if (flying) path += Math.hypot(p.x - prev.x, p.z - prev.z);
      if (!flying && wasFlying) paths.push(path);
      prev = p; wasFlying = flying;
    }
    expect(paths.length).toBeGreaterThan(0);
    for (const d of paths) expect(d).toBeGreaterThanOrEqual(flight.legDistance[0]!);
  });
});

describe('leg telemetry', () => {
  it('every leg flown is announced once: a cruise, a drift or a glide, with its distance and seconds', () => {
    const long = data((c) => { delete (c.behaviour.flight.clips as { hoverToFly?: string }).hoverToFly; delete (c.behaviour.flight.clips as { flyToHover?: string }).flyToHover; });
    const m = new CompanionMachine(long, new Map([...HELD, ['fly_forward', 4]]), seededRandom(6), { lift: LIFT });
    m.start();
    const legs: Array<{ kind: string; distance: number; seconds: number }> = [];
    for (let f = 0; f < 300 * FPS; f++) { m.step(1 / FPS); legs.push(...m.takeLegs()); }
    expect(legs.length).toBeGreaterThan(0);
    for (const l of legs) {
      expect(['cruise', 'drift', 'glide']).toContain(l.kind);
      expect(l.distance).toBeGreaterThanOrEqual(flight.legDistance[0]! - 1e-9);
      expect(l.seconds).toBeGreaterThan(0);
    }
    expect(m.takeLegs()).toEqual([]);
  });
});
