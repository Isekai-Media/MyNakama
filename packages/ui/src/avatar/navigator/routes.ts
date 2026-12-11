/**
 * The route planner: a shortest route over the surface model, made only of moves the companion
 * has. Pure; model units around the anchor (the navigator converts the surface model's metres).
 * - walk: along one surface (its walk clip);
 * - step: onto a neighbour within `stepMax` of height, across that neighbour's open (drop) side: a walk whose stand
 *   height eases over the step (the engine's "step"; no clip of its own);
 * - drop: walk off a `drop` side and fall to what lies below (the fall and landing clips);
 * - fly: a short flight (take-off, hover drift, landing) when the stage has room: the hover pose fits under the stage's
 *   top at both ends and at a cruise height whose path clears every air object.
 * Moves run across the stage (x); depth is kept. Walking is preferred, then steps, drops, flights.
 * A perch-only top (`standable: false`: too small to hold it standing) takes no walk, step or drop in: only a flight
 * that ends there, and the navigator settles it into its perch from the landing.
 * C6 (phase D, item 14): with the world's solids, no walk, step, drop or flight passes through one, no landing
 * stands inside one or hidden behind one; a walk a solid blocks on one surface is flown over when it can be.
 */
import type { SolidField } from '../companion/solids.ts';

export type EdgeKind = 'drop' | 'wall' | 'exit';
export interface NavSurface {
  id: string;
  kind: 'ground' | 'ledge' | 'perch';
  /** Height of its top (units above the ground line). */
  y: number;
  x: [number, number];
  z: [number, number];
  edges: { xMin: EdgeKind; xMax: EdgeKind; zNear: EdgeKind; zFar: EdgeKind };
  /** Does its top hold the companion standing? false: a perch-only top (default true). */
  standable?: boolean;
}

/** A sphere the flight path must clear (units). */
export interface AirObject { id: string; x: number; y: number; z: number; r: number }

export interface NavAbilities {
  walk: boolean;
  /** The highest step up or down taken by walking (units). */
  stepMax: number;
  /** Half the body's length: how far past a drop edge it lands, and how far in from an edge it stands. */
  halfLength: number;
  /** Whether it may fly: the stage's room (`topY`: the highest the hover pose's top may reach) and the hover pose. */
  flight: { ok: true; topY: number; hoverTop: number; hoverBottom: number; radius: number } | { ok: false; reason: string };
  airObjects: AirObject[];
  /** C6: the world's solids, asked from each surface's height (absent or null: none). */
  solids?: SolidField | null;
}

export type Move =
  /** `toZ`: a walk to a take-off point at another depth (R5-3); absent: the depth it stands at. */
  | { kind: 'walk'; surface: string; toX: number; toZ?: number }
  | { kind: 'step'; from: string; to: string; toX: number }
  | { kind: 'drop'; from: string; to: string; side: 'xMin' | 'xMax'; edgeX: number; landX: number }
  /** `hover` (a hover hold): it holds in the air over (toX, toZ) at `cruise` instead of landing on `to`. */
  | { kind: 'fly'; from: string; to: string; toX: number; toZ: number; cruise: number; hover?: boolean }
  /**
   * The end of a route to a place: go to the contact's placement on the surface it arrived on, face its
   * heading, and enter the posture by its stand edge (`edge`), or straight from the landing on a perch-only top (`land`).
   */
  | { kind: 'settle'; surface: string; posture: string; x: number; z: number; heading: number; entry: 'edge' | 'land' };

export type Route = { ok: true; moves: Move[] } | { ok: false; reason: string };

const STEP_COST = 0.5, DROP_COST = 1, FLY_COST = 3;
/** How finely the cruise height is searched upward for a clear path (units). */
const CRUISE_STEP = 0.1;
const EPS = 1e-6;

/** `at`/`atZ`: where the hop leaves from (it walks there first); `atZ` only when a take-off walk also changes depth. */
interface Hop { to: string; at: number; atZ?: number; land: number; cost: number; move: Move }

/**
 * `to.cruise` (round 9 slice A2, the studio's fly op from a top): the target is reached by a flight only (never a step or
 * a drop, which would not rise), at that cruise height or higher (a stand-height level, units; up to the stage's top).
 */
export function planRoute(surfaces: NavSurface[], from: { surface: string; x: number; z: number }, to: { surface: string; x: number; z?: number; cruise?: number }, a: NavAbilities): Route {
  const byId = new Map(surfaces.map((s) => [s.id, s] as const));
  if (!byId.has(from.surface)) return { ok: false, reason: `it is not on a known surface ('${from.surface}')` };
  if (!byId.has(to.surface)) return { ok: false, reason: `no surface '${to.surface}'` };
  const dist = new Map<string, number>([[from.surface, 0]]);
  const at = new Map<string, number>([[from.surface, from.x]]);
  const prev = new Map<string, { from: string; hop: Hop }>();
  const refused: string[] = [];
  const open = new Set([from.surface]);
  const done = new Set<string>();
  while (open.size) {
    const id = [...open].reduce((b, n) => (dist.get(n)! < dist.get(b)! ? n : b));
    open.delete(id);
    done.add(id);
    if (id === to.surface) break;
    for (const hop of hopsFrom(byId.get(id)!, at.get(id)!, from.z, surfaces, to, a, refused)) {
      if (done.has(hop.to)) continue;
      const cost = dist.get(id)! + hop.cost;
      if (cost < (dist.get(hop.to) ?? Infinity)) { dist.set(hop.to, cost); at.set(hop.to, hop.land); prev.set(hop.to, { from: id, hop }); open.add(hop.to); }
    }
  }
  if (!done.has(to.surface)) return { ok: false, reason: `no route to '${to.surface}'${refused.length ? `: ${[...new Set(refused)].join('; ')}` : ''}` };
  const target = byId.get(to.surface)!;
  const chain: Array<{ from: string; hop: Hop }> = [];
  for (let n = to.surface; prev.has(n); n = prev.get(n)!.from) chain.unshift(prev.get(n)!);
  const moves: Move[] = [];
  let x = from.x;
  for (const { from: f, hop } of chain) {
    // A step or drop walks to its edge; a flight walks to its take-off point when that is not where it stands (R5-3).
    if (Math.abs(hop.at - x) > EPS || hop.atZ !== undefined) moves.push({ kind: 'walk', surface: f, toX: hop.at, ...(hop.atZ !== undefined ? { toZ: hop.atZ } : {}) });
    moves.push(hop.move);
    x = hop.land;
  }
  if (Math.abs(to.x - x) > EPS) {
    const z = to.z ?? from.z, way = walkWay(a, target, x, to.x, z);
    if (way) {
      // A solid in the last walk's way: on one surface, fly over it when it can; else no route.
      const s = target, f = a.flight;
      const cruise = f.ok && moves.length === 0 && landsClear(a, s, to.x, z) ? cruiseFor(s.y, s.y, x, to.x, from.z, z, f, a.airObjects, s.id, refused, a) : null;
      if (cruise === null) return { ok: false, reason: `no route to '${to.surface}': the walk to x ${to.x.toFixed(2)} passes through '${way}'${refused.length ? `; ${[...new Set(refused)].join('; ')}` : ''}` };
      return { ok: true, moves: [{ kind: 'fly', from: s.id, to: s.id, toX: to.x, toZ: z, cruise }] };
    }
    moves.push({ kind: 'walk', surface: to.surface, toX: to.x });
  }
  return { ok: true, moves };
}

/** Every move out of a surface from where it stands. */
function hopsFrom(s: NavSurface, x: number, z: number, all: NavSurface[], target: { surface: string; x: number; z?: number; cruise?: number }, a: NavAbilities, refused: string[]): Hop[] {
  const flyInto = (id: string) => target.cruise !== undefined && id === target.surface; // a flight only, at its height
  const hops: Hop[] = [];
  const grounded = s.standable !== false; // from a top it cannot stand on, only a flight leaves
  const landOn = (b: NavSurface, near: number) => (b.id === target.surface ? target.x : Math.min(b.x[1] - a.halfLength, Math.max(b.x[0] + a.halfLength, near)));
  for (const b of all) {
    if (b.id === s.id) continue;
    const dy = b.y - s.y;
    if (grounded && a.walk && Math.abs(dy) <= a.stepMax + EPS && overlap(s.z, b.z)) {
      if (b.standable === false) { refused.push(`'${b.id}' is too small to stand on (a perch, entered from the air)`); continue; }
      // Up onto b across b's open side (it must lie on s); down off s's open side onto b (b must lie under it).
      const [over, under] = dy >= 0 ? [b, s] : [s, b];
      for (const side of ['xMin', 'xMax'] as const) {
        if (over.edges[side] !== 'drop') continue;
        const edgeX = over.x[side === 'xMin' ? 0 : 1];
        if (edgeX < under.x[0] - EPS || edgeX > under.x[1] + EPS) continue;
        const land = landOn(b, edgeX);
        const way = walkWay(a, s, x, edgeX, z);
        if (way || !landsClear(a, b, land, z)) { refused.push(`a step onto '${b.id}' is blocked${way ? ` by '${way}'` : ` (it would stand inside or behind a solid at x ${land.toFixed(2)})`}`); continue; }
        if (!flyInto(b.id)) hops.push({ to: b.id, at: edgeX, land, cost: Math.abs(x - edgeX) + STEP_COST, move: { kind: 'step', from: s.id, to: b.id, toX: land } });
      }
    }
  }
  for (const side of ['xMin', 'xMax'] as const) {
    if (!grounded || !a.walk || s.edges[side] !== 'drop') continue;
    const edgeX = s.x[side === 'xMin' ? 0 : 1];
    const landX = edgeX + (side === 'xMin' ? -1 : 1) * a.halfLength;
    const below = all.filter((b) => b.id !== s.id && b.standable !== false && b.y < s.y - a.stepMax - EPS && landX >= b.x[0] && landX <= b.x[1] && overlap(s.z, b.z)).sort((p, q) => q.y - p.y)[0];
    if (!below) continue;
    const way = walkWay(a, s, x, edgeX, z);
    if (way || !landsClear(a, below, landX, z)) { refused.push(`a drop onto '${below.id}' is blocked${way ? ` by '${way}'` : ` (it would land inside or behind a solid at x ${landX.toFixed(2)})`}`); continue; }
    if (!flyInto(below.id)) hops.push({ to: below.id, at: edgeX, land: landX, cost: Math.abs(x - edgeX) + DROP_COST, move: { kind: 'drop', from: s.id, to: below.id, side, edgeX, landX } });
  }
  const f = a.flight;
  if (!f.ok) { refused.push(f.reason); return hops; }
  for (const b of all) {
    if (b.id === s.id) continue;
    if (b.standable === false && b.id !== target.surface) continue; // a perch-only top is only ever the destination
    const toZ = b.id === target.surface && target.z !== undefined ? target.z : Math.min(b.z[1], Math.max(b.z[0], z));
    // From where it stands first; refused there (R5-3: parked past the landing area by the trunk), it walks along its
    // surface to the nearest take-off point that clears, then flies. A refusal is said once, for where it stands.
    let said = false;
    for (const from of takeOffPoints(s, x, z, grounded && a.walk, a)) {
      const why: string[] = [];
      const toX = landOn(b, from.x);
      if (!landsClear(a, b, toX, toZ)) why.push(`a landing on '${b.id}' at x ${toX.toFixed(2)} would stand inside or behind a solid`);
      const cruise = why.length ? null : cruiseFor(s.y, b.y, from.x, toX, from.z, toZ, f, a.airObjects, b.id, why, a, flyInto(b.id) ? target.cruise : undefined);
      if (!said) { refused.push(...why); said = true; }
      if (cruise === null) continue;
      const walkTo = from.x === x && from.z === z ? undefined : from.z;
      hops.push({ to: b.id, at: from.x, atZ: walkTo, land: toX, cost: FLY_COST + Math.hypot(from.x - x, from.z - z) + Math.abs(from.x - toX), move: { kind: 'fly', from: s.id, to: b.id, toX, toZ, cruise } });
      break;
    }
  }
  return hops;
}

/** How finely a surface is searched for a take-off point when it cannot fly from where it stands (units). */
const TAKE_OFF_STEP = 0.1;
/**
 * Where a flight off s may take off: where it stands, then (it walks there first) points on s, nearest first, at least
 * half a body in from its ends, standing clear and reached by a clear straight walk (any depth on s: chain r2 stood at
 * the trunk's own depth, where every walk along it met `trunk_low`). Lazily: the search stops at the first point a
 * flight clears (a route is planned once per request; the worst case, nothing clears, tries every point).
 */
function* takeOffPoints(s: NavSurface, x: number, z: number, walks: boolean, a: NavAbilities): Generator<{ x: number; z: number }> {
  yield { x, z };
  if (!walks) return;
  const lo = s.x[0] + a.halfLength, hi = s.x[1] - a.halfLength;
  const points: Array<{ x: number; z: number }> = [];
  for (let px = lo; px <= hi + EPS; px += TAKE_OFF_STEP) {
    for (let pz = s.z[0]; pz <= s.z[1] + EPS; pz += TAKE_OFF_STEP) {
      if (Math.hypot(px - x, pz - z) > TAKE_OFF_STEP / 2) points.push({ x: px, z: pz });
    }
  }
  points.sort((p, q) => Math.hypot(p.x - x, p.z - z) - Math.hypot(q.x - x, q.z - z));
  for (const p of points) if (landsClear(a, s, p.x, p.z) && !walkWay(a, s, x, p.x, p.z, z)) yield p;
}

/** The lowest cruise height whose path (up, across, down) keeps the hover pose clear of every air object; null if none. */
function cruiseFor(hA: number, hB: number, xA: number, xB: number, zA: number, zB: number, f: Extract<NavAbilities['flight'], { ok: true }>, air: AirObject[], to: string, refused: string[], a?: NavAbilities, min?: number): number | null {
  const max = f.topY - f.hoverTop;
  // `min`: the asked cruise (A2), held inside the stage's top; never under the higher of the two surfaces.
  const lo = Math.max(hA, hB, min === undefined ? -Infinity : Math.min(min, max));
  if (lo > max + EPS) { refused.push(`no room to hover at '${to}' under the stage's top`); return null; }
  const mid = (f.hoverBottom + f.hoverTop) / 2, r = Math.max(f.radius, (f.hoverTop - f.hoverBottom) / 2);
  for (let c = lo; c <= max + EPS; c += CRUISE_STEP) {
    const legs: Array<[[number, number, number], [number, number, number]]> = [
      [[xA, hA + mid, zA], [xA, c + mid, zA]], [[xA, c + mid, zA], [xB, c + mid, zB]], [[xB, c + mid, zB], [xB, hB + mid, zB]],
    ];
    const c1 = Math.min(c, max);
    if (air.every((o) => legs.every(([p, q]) => segmentDistance(p, q, [o.x, o.y, o.z]) >= o.r + r)) && !flightBlocked(a?.solids, hA, hB, xA, xB, zA, zB, c1)) return c1;
  }
  refused.push(a?.solids ? `an air object or a solid blocks every flight path to '${to}'` : `an air object blocks every flight path to '${to}'`);
  return null;
}

/**
 * C6: the solid in a walk's way along surface s at depth z (one it already stands in does not hold it); null: clear or
 * no solids. `z0`: the depth it starts from, when the walk also moves in depth (a take-off point, R5-3).
 */
function walkWay(a: NavAbilities, s: NavSurface, x0: number, x1: number, z: number, z0 = z): string | null {
  const f = a.solids?.withFloor(s.y);
  return f?.walkPath(x0, z0, x1, z, f.under(x0, z0))?.id ?? null;
}

/** C6: standing at (x, z) on surface s is neither inside a solid nor hidden behind one from the camera. */
function landsClear(a: NavAbilities, s: NavSurface, x: number, z: number): boolean {
  const f = a.solids?.withFloor(s.y);
  return !f || (!f.standing(x, z) && !f.hiddenStanding(x, z));
}

/** C6: a flight's three legs (up at A, across at the cruise height c, down at B) meet a solid. */
function flightBlocked(field: SolidField | null | undefined, hA: number, hB: number, xA: number, xB: number, zA: number, zB: number, c: number): boolean {
  if (!field) return false;
  return !!(field.withFloor(hA).column(xA, zA, c - hA) ?? field.withFloor(c).airPath(xA, zA, 0, xB, zB, 0) ?? field.withFloor(hB).column(xB, zB, c - hB));
}

const overlap = (a: [number, number], b: [number, number]) => a[0] <= b[1] + EPS && b[0] <= a[1] + EPS;

function segmentDistance(p: [number, number, number], q: [number, number, number], c: [number, number, number]): number {
  const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], w = [c[0] - p[0], c[1] - p[1], c[2] - p[2]];
  const dd = d[0]! ** 2 + d[1]! ** 2 + d[2]! ** 2;
  const t = dd > 0 ? Math.max(0, Math.min(1, (w[0]! * d[0]! + w[1]! * d[1]! + w[2]! * d[2]!) / dd)) : 0;
  return Math.hypot(p[0] + t * d[0]! - c[0], p[1] + t * d[1]! - c[1], p[2] + t * d[2]! - c[2]);
}
