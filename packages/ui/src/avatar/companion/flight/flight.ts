/**
 * Slice 3's flight data, resolved against the model, and the plans the core flies (pure, no three.js).
 *
 * Who owns height: the take-off clip's root carries the body from standing to hover height (its LIFT, read from
 * the clip by the actor, never a constant); the hover and fly loops hold that height (their bob is the clip's);
 * the engine owns every further climb or descent as an eased offset on top; the land clip carries the body from
 * hover height back down, so the engine first brings its offset back to 0.
 */
import type { CompanionData, FlightSpec, RoamBounds } from '../behaviour.ts';
import { cyclesFor } from '../tracks.ts';

export interface Flight extends FlightSpec {
  takeOffSeconds: number;
  landSeconds: number;
  hoverCycle: number;
  /** How high the take-off clip's root rises (model units): the altitude the hover loop rides at. */
  lift: number;
  /** The cruise loop and its recorded speed; null when the companion flies hover only. */
  cruise: { clip: string; cycle: number; speed: number } | null;
  /** Why it flies hover only (no fly legs); null when it can cruise. */
  hoverOnly: string | null;
  /** The hover ⇄ fly edge clips the model holds (null = a crossfade instead). Only with a cruise. */
  edges: { in: Edge | null; out: Edge | null };
  /** Why the model's edge clips are not played on this stage (a leg with them would not fit; crossfades instead), or null. */
  edgesSkipped: string | null;
  /**
   * The edge clips the model holds, whether or not this stage's own legs fit them (round 7: a cruise across the stage that
   * holds a whole edged leg plays them, cruiseAcross). Only with a cruise.
   */
  authoredEdges: { in: Edge | null; out: Edge | null };
}

/** An edge clip between hover and the cruise, played once: the travel ramps up (or down) over its length. */
export interface Edge { clip: string; seconds: number }

/** Where the companion is in the air: ground-plane x, z and the engine's altitude offset y (on top of the lift). */
export interface AirPos { x: number; z: number; y: number }
/** One fly leg: turn to `heading`, cruise whole `cycles`, easing the altitude offset to `alt`. */
export interface FlyLeg { heading: number; cycles: number; alt: number; /** This leg's own edges (a cruise across, round 7); absent: the stage's. */ edges?: Flight['edges'] }

const ALT_EPS = 1e-6;
const inRange = (v: number, r: [number, number]) => v >= r[0] - ALT_EPS && v <= r[1] + ALT_EPS;
export const inArea = (p: { x: number; z: number }, b: RoamBounds) => inRange(p.x, b.x) && inRange(p.z, b.z);

/** The flight the model can do, or why it cannot fly at all (a missing clip, an unreadable or out-of-bounds lift). */
export function resolveFlight(data: CompanionData, durations: ReadonlyMap<string, number>, lift: number | null): { flight: Flight | null; off: string | null } {
  const f = data.behaviour.flight;
  if (!f) return { flight: null, off: 'no flight block' };
  for (const clip of [f.clips.takeOff, f.clips.hover, f.clips.land]) {
    if (!durations.has(clip)) return { flight: null, off: `the model does not hold '${clip}' yet` };
  }
  if (lift === null) return { flight: null, off: `cannot read how high '${f.clips.takeOff}' lifts '${f.rootBone}' (no ${f.rootBone}.position track)` };
  if (!inRange(lift, f.bounds.y)) return { flight: null, off: `'${f.clips.takeOff}' lifts ${lift.toFixed(3)} u, outside bounds.y [${f.bounds.y.join(', ')}]` };
  const fly = f.clips.fly;
  const cycle = fly ? durations.get(fly) : undefined;
  const speed = fly ? data.speeds[fly]?.groundSpeedUnitsPerSecond : undefined;
  let hoverOnly: string | null = null;
  let edges: Flight['edges'] = { in: null, out: null };
  let edgesSkipped: string | null = null;
  if (!fly) hoverOnly = 'no fly clip named';
  else if (!cycle) hoverOnly = `the model does not hold '${fly}' yet`;
  else if (!speed) hoverOnly = `creature.json has no cruise speed for '${fly}' (speeds.${fly}.groundSpeedUnitsPerSecond)`;
  else if (cycle <= f.fades.fly) hoverOnly = `'${fly}' is not longer than its fade in`;
  else {
    const authored = edgesOf(f, durations);
    const withEdges = legMisfit(f, speed, cycle, authored);
    if (!withEdges) edges = authored;
    else if (authored.in || authored.out) {
      // The edge clips stretch one leg past what this stage holds: crossfaded legs (the cruise cycle alone) before hover only.
      const crossfaded = legMisfit(f, speed, cycle, { in: null, out: null });
      if (crossfaded) hoverOnly = crossfaded;
      else edgesSkipped = `a leg with '${[authored.in?.clip, authored.out?.clip].filter(Boolean).join("' and '")}' would not fit (${withEdges}): crossfades instead`;
    } else hoverOnly = withEdges;
  }
  return {
    flight: {
      ...f,
      takeOffSeconds: durations.get(f.clips.takeOff)!, landSeconds: durations.get(f.clips.land)!, hoverCycle: durations.get(f.clips.hover)!,
      lift, cruise: hoverOnly ? null : { clip: fly!, cycle: cycle!, speed: speed! }, hoverOnly,
      edges: hoverOnly ? { in: null, out: null } : edges, edgesSkipped: hoverOnly ? null : edgesSkipped,
      authoredEdges: hoverOnly ? { in: null, out: null } : edgesOf(f, durations),
    },
    off: null,
  };
}

/**
 * Why one leg does not fit the stage, or null. Homing flies across the stage (along x, keeping its depth) and lands
 * within this of the anchor (whole cycles toward it), so the landing area must hold that much each side; and the
 * flight's width must hold one whole leg.
 */
function legMisfit(f: FlightSpec, speed: number, cycle: number, edges: Flight['edges']): string | null {
  const leg = legOf(f, speed, cycle, edges).distance(1);
  const need = Math.max(speed * cycle, leg) / 2;
  const room = Math.min(-f.landBounds.x[0], f.landBounds.x[1]);
  const width = f.bounds.x[1] - f.bounds.x[0];
  if (need > room) return `the landing area (${room.toFixed(3)} u around the anchor) is narrower than half a fly leg (${need.toFixed(3)} u)`;
  if (leg > width) return `the flight's width (${width.toFixed(3)} u) is shorter than one fly leg (${leg.toFixed(3)} u)`;
  return null;
}

/** The engine's altitude offset range: the bounds' altitude minus what the clip already lifts. */
export const offsetRange = (f: Flight): [number, number] => [f.bounds.y[0] - f.lift, f.bounds.y[1] - f.lift];

/** A new altitude offset to climb or descend to, drawn inside the bounds. */
export function drawOffset(f: Flight, random: () => number): number {
  const [lo, hi] = offsetRange(f);
  return lo + (hi - lo) * random();
}

/** Seconds an eased climb from `from` to `to` takes. */
export const climbSeconds = (f: Flight, from: number, to: number) => Math.abs(to - from) / f.climbUnitsPerSecond;

/** A target altitude no steeper than the climb speed allows over `seconds`. */
const reachable = (f: Flight, from: number, to: number, seconds: number) => {
  const max = f.climbUnitsPerSecond * seconds;
  return from + Math.max(-max, Math.min(max, to - from));
};

function edgesOf(f: FlightSpec, durations: ReadonlyMap<string, number>): Flight['edges'] {
  const edge = (clip?: string): Edge | null => { const seconds = clip ? durations.get(clip) : undefined; return clip && seconds && seconds > 0 ? { clip, seconds } : null; };
  return { in: edge(f.clips.hoverToFly), out: edge(f.clips.flyToHover) };
}

/**
 * The shape of one fly leg in time: `lead` seconds of the in-edge before the cruise loop (0 without one), the speed
 * ramping in over `rampIn` (the edge, or the hover → fly crossfade) and out over `rampOut` after the last cruise seam
 * (the out-edge, or the arrival: `arriveSeconds`, else the fly → hover crossfade); `distance(n)` is how far a leg of n whole
 * cruise cycles carries it.
 */
export function legOf(f: FlightSpec, speed: number, cycle: number, edges: Flight['edges']) {
  const lead = edges.in?.seconds ?? 0, rampIn = edges.in?.seconds ?? f.fades.fly, rampOut = edges.out?.seconds ?? f.arriveSeconds ?? f.fades.hover;
  return {
    lead, rampIn, rampOut,
    distance: (cycles: number) => speed * (lead + cycles * cycle - rampIn / 2 + rampOut / 2),
    cycles: (want: number) => cyclesFor(want - speed * lead, speed, cycle, rampIn, rampOut),
  };
}

export const flightLeg = (f: Flight) => legOf(f, f.cruise!.speed, f.cruise!.cycle, f.edges);
const legLength = (f: Flight, cycles: number) => flightLeg(f).distance(cycles);

/**
 * A wander leg: a drawn length (whole cycles) to a drawn depth inside the bounds, its direction across the stage the side
 * with room (either, drawn, when both have it), so a wide, shallow stage gets legs across it. Null if none fits.
 */
/** A leg's end and its height (the engine's offset): may it fly there? (the world's solids; absent: anywhere in the bounds). */
type LegCheck = (to: { x: number; z: number }, alt: number) => boolean;

export function planLeg(f: Flight, from: AirPos, random: () => number, ok?: LegCheck): FlyLeg | null {
  const c = f.cruise!;
  for (let attempt = 0; attempt < 16; attempt++) {
    const want = f.legDistance[0] + (f.legDistance[1] - f.legDistance[0]) * random();
    const cycles = flightLeg(f).cycles(want);
    const d = legLength(f, cycles);
    const dz = f.bounds.z[0] + (f.bounds.z[1] - f.bounds.z[0]) * random() - from.z;
    if (Math.abs(dz) > d) continue;
    const across = Math.sqrt(d * d - dz * dz);
    const first = random() < 0.5 ? 1 : -1;
    for (const side of [first, -first]) {
      if (!inArea({ x: from.x + side * across, z: from.z + dz }, f.bounds)) continue;
      const alt = reachable(f, from.y, drawOffset(f, random), flightLeg(f).lead + cycles * c.cycle);
      if (ok && !ok({ x: from.x + side * across, z: from.z + dz }, alt)) continue;
      return { heading: Math.atan2(side * across, dz), cycles, alt };
    }
  }
  return null;
}

/** Headings a cruise across tries (every 5 deg). */
const ACROSS_STEP = Math.PI / 36;
/** The heights a cruise across tries, as fractions of the way from where it flies to the ceiling. */
const ACROSS_HEIGHTS = [0, 0.25, 0.5, 0.75, 1];
/** The grid a cruise across searches for a start on the landing area, units. */
const ACROSS_GRID = 0.25;

/**
 * Round 7 (step a, the cruise guard): the longest leg that plays the model's edge clips WHOLE (hover_to_fly, whole cruise
 * cycles, fly_to_hover), inside the flight bounds and ending in the landing area. On a stage whose own legs crossfade
 * (savanna: a 1.471 u landing area against a 1.500 u half-leg) a diagonal across the stage can still hold one. From where
 * it hovers first; else from a start on the landing area (a 0.25 u grid) it can drift to clear, the nearest first: it
 * drifts there, then cruises. Per start: the most cycles, then the heading most across the screen (the side-on cruise
 * reads best), at the height it flies or climbing on the way up to the ceiling. `okFrom(start)`: the world's check of a
 * leg from that start (absent: anywhere in the bounds).
 *
 * Heading-aware bodies (2026-10-28): a start is tried at every height it can be reached at, reached as the machine flies
 * there (a climb in place first, then level), never only the lowest: savanna's one diagonal is clear from 0.75 u up,
 * and the search had taken each start at 0 and swept the leg through the rock steps from there. From where it hovers,
 * a climb in place first is a start too.
 */
export function cruiseAcross(f: Flight, from: AirPos, okFrom?: (start: AirPos) => LegCheck | undefined): { leg: FlyLeg | null; start: AirPos | null; why: string | null } {
  const c = f.cruise, e = f.authoredEdges;
  if (!c) return { leg: null, start: null, why: `it flies hover only (${f.hoverOnly})` };
  if (!e.in || !e.out) return { leg: null, start: null, why: 'the model holds no hover ⇄ fly edge clips' };
  const shape = legOf(f, c.speed, c.cycle, e), hi = Math.max(from.y, offsetRange(f)[1]);
  let inBounds = 0;
  const heights = (y: number) => ACROSS_HEIGHTS.map((k) => y + (hi - y) * k);
  const legFrom = (s: AirPos): FlyLeg | null => {
    const ok = okFrom?.(s);
    for (let cycles = 8; cycles >= 1; cycles--) {
      const d = shape.distance(cycles);
      let best: FlyLeg | null = null, bestAcross = -1;
      for (let h = -Math.PI; h < Math.PI; h += ACROSS_STEP) {
        const end = { x: s.x + Math.sin(h) * d, z: s.z + Math.cos(h) * d };
        if (!inArea(end, f.landBounds) || !inArea(end, f.bounds)) continue;
        inBounds++;
        const alt = ok ? heights(s.y).find((a) => ok(end, a)) : s.y;
        if (alt === undefined) continue;
        const across = Math.abs(Math.sin(h));
        if (across > bestAcross) { bestAcross = across; best = { heading: h, cycles, alt, edges: e }; }
      }
      if (best) return best;
    }
    return null;
  };
  const toStart = okFrom?.(from);
  /** It can climb in place to `y` where it hovers (no heading: the circle), and hover there in view. */
  const climbs = (y: number) => Math.abs(y - from.y) <= ALT_EPS || !toStart || toStart(from, y);
  /** The heights it can reach `s` at: the climb in place, then level across. */
  const reachAt = (s: { x: number; z: number }) => heights(from.y).filter((y) => climbs(y) && (!okFrom || (okFrom({ ...from, y })?.(s, y) ?? true)));
  for (const y of heights(from.y)) {
    if (!climbs(y)) continue;
    const here = legFrom({ ...from, y });
    if (here) return { leg: here, start: Math.abs(y - from.y) <= ALT_EPS ? null : { ...from, y }, why: null };
  }
  // From a start it drifts to first: the landing area's grid, the nearest first, whose drift there is clear.
  const starts: AirPos[] = [];
  for (let x = f.landBounds.x[0]; x <= f.landBounds.x[1] + ALT_EPS; x += ACROSS_GRID) {
    for (let z = f.landBounds.z[0]; z <= f.landBounds.z[1] + ALT_EPS; z += ACROSS_GRID) if (inArea({ x, z }, f.bounds)) starts.push({ x, z, y: from.y });
  }
  starts.sort((a, b) => Math.hypot(a.x - from.x, a.z - from.z) - Math.hypot(b.x - from.x, b.z - from.z));
  let reached = 0;
  for (const s of starts) {
    const ys = okFrom ? reachAt(s) : [from.y];
    if (!ys.length) continue;
    reached++;
    for (const y of ys) {
      const leg = legFrom({ ...s, y });
      if (leg) return { leg, start: { ...s, y }, why: null };
    }
  }
  return { leg: null, start: null, why: `no leg with '${e.in.clip}' and '${e.out.clip}' whole (${shape.distance(1).toFixed(3)} u at least) fits from x ${from.x.toFixed(2)}, z ${from.z.toFixed(2)} or from any start it can drift to (${reached} of ${starts.length} starts reachable): ${inBounds ? `${inBounds} leg end(s) in the landing area, each refused by the world's solids` : 'no end lands in the landing area inside the flight bounds'} (flight x [${f.bounds.x.map((v) => v.toFixed(2)).join(', ')}] z [${f.bounds.z.map((v) => v.toFixed(2)).join(', ')}]; landing x [${f.landBounds.x.map((v) => v.toFixed(2)).join(', ')}] z [${f.landBounds.z.map((v) => v.toFixed(2)).join(', ')}])` };
}

/**
 * The leg home: across the stage toward the anchor (along x, keeping its depth, already inside the band), the whole
 * cycles that end inside the landing area, descending toward 0.
 */
export function homeLeg(f: Flight, from: AirPos, ok?: LegCheck): FlyLeg | null {
  const c = f.cruise!;
  const d = Math.abs(from.x);
  const heading = Math.atan2(-from.x, 0);
  const n0 = flightLeg(f).cycles(d);
  let best: FlyLeg | null = null, miss = Infinity;
  for (const cycles of [n0 - 1, n0, n0 + 1].filter((n) => n >= 1)) {
    const len = legLength(f, cycles);
    const end = { x: from.x + Math.sin(heading) * len, z: from.z };
    if (inArea(end, f.landBounds) && Math.abs(len - d) < miss) {
      const alt = reachable(f, from.y, 0, flightLeg(f).lead + cycles * c.cycle);
      if (ok && !ok(end, alt)) continue;
      miss = Math.abs(len - d);
      best = { heading, cycles, alt };
    }
  }
  return best;
}
