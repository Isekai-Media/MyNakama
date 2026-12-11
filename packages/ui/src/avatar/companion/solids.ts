/**
 * C6 on the companion (phase D, item 14): the world's solid volumes (contracts/obstacle.ts) in the
 * companion's own units around its anchor, and the questions every move asks of them. The machine (the life's walks,
 * pivots, legs, drifts, glides, hover points and landings) and the navigator (routes) both ask here; nothing here knows
 * a species. A body is a yaw-free circle with a height range (the actor's swept body), so a pivot in place never
 * reaches past it: a spot that is clear is clear for every heading.
 *
 * Heading-aware bodies (2026-10-28): every move turns in place, then travels straight along its heading (a walk, a
 * leg, a drift, a glide). A body may carry its own box, so a straight way sweeps that box along its direction instead
 * of the circle: the wingspan across the heading, not a disc. The spots where it turns keep the circle.
 */
import { footprintOverlap, obstacleFootprint, rectOverlap, capsuleOverlap, type ManifestObstacle } from '../contracts/obstacle.ts';

/**
 * A body's own box on the ground plane, in its own frame (along = its heading): half extents and the centre's offset
 * from its anchor, in units. Leans included where it leans. `reach`: the circle about the anchor the same poses fit in
 * (their farthest vertex); a way's body is then the box and that circle at once, so the box's empty corners are not
 * counted as body.
 */
export interface OrientedBox { along: number; across: number; offAlong: number; offAcross: number; reach?: number }

/**
 * A body around its placement: radius on the ground plane (the circle it sweeps when it turns in place), height range
 * above the floor it stands on (units), and its own box when known (what a straight way sweeps).
 */
interface BodyShape { r: number; yMin: number; yMax: number; box?: OrientedBox }
interface Point3 { x: number; y: number; z: number }

/** The solids and the camera, in the companion's units around its anchor (y from the ground). */
export interface SolidWorld { solids: ManifestObstacle[]; eye: Point3 | null }

/** The bodies the actor measured: standing, the hover pose at the take-off's lift (null: it cannot fly), and the wings' spread at take-off. */
export interface SolidBodies { ground: BodyShape; air: BodyShape | null; takeOffRadius: number }

/** Path samples at most this fraction of the body's radius apart (exact enough for a circle against a convex volume). */
const SAMPLE_PER_RADIUS = 0.5;
/** A sightline is sampled this many times per unit of its length (the hidden check). */
const SIGHT_SAMPLES_PER_UNIT = 40;
/** A way shorter than this has no heading: the circle is swept (a climb in place, a turn on the spot). */
const NO_HEADING = 1e-6;
/** Within this a body touches a solid without overlapping it. */
const TOUCH_EPS = 1e-4;
/** A standing body's lowest point is taken this far above its floor (units): paws resting on a top are never inside it. */
const FOOT_CLEAR = 0.01;

function overlaps(o: ManifestObstacle, x: number, z: number, r: number, y0: number, y1: number): boolean {
  const f = obstacleFootprint(o);
  return y1 > f.y[0] + TOUCH_EPS && y0 < f.y[1] - TOUCH_EPS && footprintOverlap(o, x, z, r) > TOUCH_EPS;
}

/** A manifest's obstacles scaled from metres to the companion's units (yaw kept). */
function obstaclesInUnits(obstacles: readonly ManifestObstacle[], metresPerUnit: number): ManifestObstacle[] {
  const k = 1 / metresPerUnit, v = (p: [number, number, number]): [number, number, number] => [p[0] * k, p[1] * k, p[2] * k];
  return obstacles.map((o) => (o.kind === 'box'
    ? { ...o, center: v(o.center), size: v(o.size) }
    : { ...o, base: v(o.base), radiusM: o.radiusM * k, heightM: o.heightM * k }));
}

/**
 * The solid field a stage gives its companion: the world's obstacles (metres) and the camera (units, around the anchor:
 * the frame's distance and height). Null when the world declares none (a world without C6 behaves as before).
 */
function solidWorld(world: { obstacles?: ManifestObstacle[] } | null, metresPerUnit: number, eye: Point3 | null): SolidWorld | null {
  const list = world?.obstacles ?? [];
  return list.length ? { solids: obstaclesInUnits(list, metresPerUnit), eye } : null;
}

/**
 * What a stage hands its companion (`actor.setObstacles(stageSolids(world, frame, mpu))`, on every layout): the world's
 * obstacles and the stage camera, at the frame's distance and height straight in front of the anchor.
 */
export function stageSolids(world: { obstacles?: ManifestObstacle[] } | null, frame: { distance: number; cameraY: number } | null, metresPerUnit: number): SolidWorld | null {
  return solidWorld(world, metresPerUnit, frame ? { x: 0, y: frame.cameraY, z: frame.distance } : null);
}

/** The search ring: this many headings per ring, rings this far apart (units), out to this reach. */
const RING_HEADINGS = 24, RING_STEP = 0.02, RING_REACH = 2;

/**
 * The nearest point to (x, z), on rings around it, where `clear` holds and `inside` (the bounds it must stay in) too;
 * null when none within reach. The point itself first. On one ring: across the stage before depth, then the side
 * nearer `toward` (where the companion is: a goal moved out of a rock stays on its side of it).
 */
/**
 * The nearest clear landing on the floor to (x, z), inside `inside` (the one search both directed flights share: from
 * the ground, machine.directFlyTo; from a top, StageView.flyFromTop): a point where the body stands in no solid and is
 * hidden behind none, and whose landing column (the wings, from the paws up to `alt` above the floor: the height the
 * descent starts from) meets none. The point itself when clear; null when none within reach.
 */
export function clearLanding(field: SolidField, x: number, z: number, inside: (x: number, z: number) => boolean, alt = 0): { x: number; z: number } | null {
  return nearestClear(x, z, (cx, cz) => !field.column(cx, cz, alt) && !field.hiddenStanding(cx, cz), inside);
}

export function nearestClear(x: number, z: number, clear: (x: number, z: number) => boolean, inside: (x: number, z: number) => boolean, toward?: { x: number; z: number }, rings: { step: number; reach: number } = { step: RING_STEP, reach: RING_REACH }): { x: number; z: number } | null {
  if (inside(x, z) && clear(x, z)) return { x, z };
  for (let d = rings.step; d <= rings.reach + 1e-9; d += rings.step) {
    let best: { x: number; z: number } | null = null, bestScore = Infinity;
    for (let k = 0; k < RING_HEADINGS; k++) {
      const a = (k / RING_HEADINGS) * 2 * Math.PI, px = x + Math.sin(a) * d, pz = z + Math.cos(a) * d;
      // On one ring, prefer across the stage (x) over depth: the camera reads a sideways step, not one into the scene.
      const score = Math.abs(Math.cos(a)) + (toward ? 1e-3 * Math.hypot(px - toward.x, pz - toward.z) : 0);
      if (score < bestScore && inside(px, pz) && clear(px, pz)) { best = { x: px, z: pz }; bestScore = score; }
    }
    if (best) return best;
  }
  return null;
}

/** The questions a move asks. Heights are absolute (from the ground); `floor` is what it stands on now. */
export class SolidField {
  /** The height of the surface it stands on (units): the actor's stand height. */
  floor = 0;

  constructor(readonly world: SolidWorld, readonly bodies: SolidBodies) {}

  /** The same field asked from another floor (a route's surfaces, a flight's cruise height): the solids and bodies shared. */
  withFloor(h: number): SolidField {
    const f = new SolidField(this.world, this.bodies);
    f.floor = h;
    return f;
  }

  /** The first solid a circle of radius r at (x, z), spanning [y0, y1] absolute, overlaps; null when clear. */
  hit(x: number, z: number, r: number, y0: number, y1: number, skip?: ReadonlySet<string>): ManifestObstacle | null {
    for (const o of this.world.solids) if (!skip?.has(o.id) && overlaps(o, x, z, r, y0, y1)) return o;
    return null;
  }

  /** Every solid the standing body overlaps at (x, z) now (a stage that placed it inside one: a move may walk it out). */
  under(x: number, z: number): Set<string> {
    const g = this.bodies.ground, [y0, y1] = this.stand();
    return new Set(this.world.solids.filter((o) => overlaps(o, x, z, g.r, y0, y1)).map((o) => o.id));
  }

  /** The standing body at (x, z): the solid it would stand inside, or null. */
  standing(x: number, z: number, skip?: ReadonlySet<string>): ManifestObstacle | null {
    const [y0, y1] = this.stand();
    return this.hit(x, z, this.bodies.ground.r, y0, y1, skip);
  }

  /** The hover pose at (x, z), raised `alt` above the take-off's lift: the solid it would hover inside, or null. */
  hovering(x: number, z: number, alt: number): ManifestObstacle | null {
    const a = this.bodies.air;
    return a ? this.hit(x, z, a.r, this.floor + a.yMin + alt, this.floor + a.yMax + alt) : null;
  }

  /** The column a take-off or a landing sweeps at (x, z): the wings' spread (plus `pad` to spare), from the paws to the hover pose at `alt`. */
  column(x: number, z: number, alt = 0, pad = 0): ManifestObstacle | null {
    const c = this.columnBody(alt, pad);
    return this.hit(x, z, c.r, c.y0, c.y1);
  }

  /**
   * Round 11 (N9): does this one solid block the column at (x, z), as `column` would find it? A search over many points
   * tries the last solid that blocked one first: one overlap test, never a scan of every solid, the same answer.
   */
  columnOver(o: ManifestObstacle, x: number, z: number, alt = 0, pad = 0): boolean {
    const c = this.columnBody(alt, pad);
    return overlaps(o, x, z, c.r, c.y0, c.y1);
  }

  /** The column's body: the widest of the standing, take-off and hover radii, from the feet to the hover's top at `alt`. */
  private columnBody(alt: number, pad: number): { r: number; y0: number; y1: number } {
    const g = this.bodies.ground, a = this.bodies.air;
    return { r: Math.max(this.bodies.takeOffRadius, g.r, a?.r ?? 0) + pad, y0: this.floor + Math.max(FOOT_CLEAR, Math.min(g.yMin, a?.yMin ?? g.yMin)), y1: this.floor + Math.max(g.yMax, (a?.yMax ?? g.yMax) + alt) };
  }

  /** A straight walk from (x0, z0) to (x1, z1): the first solid the standing body meets on the way, or null. */
  walkPath(x0: number, z0: number, x1: number, z1: number, skip?: ReadonlySet<string>): ManifestObstacle | null {
    return this.sweep(x0, z0, x1, z1, this.bodies.ground, () => this.stand(), skip);
  }

  /** A straight flight from (x0, z0) at alt0 to (x1, z1) at alt1 (the hover pose's height eased between): the first solid met, or null. `skip`: solids not asked (round 10b: those it already meets where it is). */
  airPath(x0: number, z0: number, alt0: number, x1: number, z1: number, alt1: number, skip?: ReadonlySet<string>): ManifestObstacle | null {
    const a = this.bodies.air;
    if (!a) return null;
    // Either height along the way: the climb eases, so the body may be anywhere between the two.
    const lo = Math.min(alt0, alt1), hi = Math.max(alt0, alt1);
    return this.sweep(x0, z0, x1, z1, a, () => [this.floor + a.yMin + lo, this.floor + a.yMax + hi] as const, skip);
  }

  /**
   * Round 10: a flight along which the body is still turning (a banked curve whose course leads its heading, bank.ts): it
   * may face any way on the way, so the yaw-free circle is swept, as at a spot where it turns, never the heading's box.
   */
  airTurning(x0: number, z0: number, alt0: number, x1: number, z1: number, alt1: number): ManifestObstacle | null {
    const a = this.bodies.air;
    if (!a) return null;
    const lo = Math.min(alt0, alt1), hi = Math.max(alt0, alt1);
    return this.along(x0, z0, x1, z1, a.r, () => [this.floor + a.yMin + lo, this.floor + a.yMax + hi] as const);
  }

  /**
   * Whether a body there is hidden from the camera: the sightline from the eye to the body's centre (its height range's
   * middle) passes through a solid. Returns that solid, or null (no camera: never hidden).
   */
  hidden(x: number, z: number, y0: number, y1: number): ManifestObstacle | null {
    const e = this.world.eye;
    if (!e) return null;
    const ty = (y0 + y1) / 2, len = Math.hypot(x - e.x, ty - e.y, z - e.z), n = Math.max(2, Math.ceil(len * SIGHT_SAMPLES_PER_UNIT));
    for (const o of this.world.solids) {
      const f = obstacleFootprint(o);
      for (let i = 1; i < n; i++) {
        const t = i / n, px = e.x + (x - e.x) * t, py = e.y + (ty - e.y) * t, pz = e.z + (z - e.z) * t;
        if (py > f.y[0] + TOUCH_EPS && py < f.y[1] - TOUCH_EPS && footprintOverlap(o, px, pz, 0) > TOUCH_EPS) return o;
      }
    }
    return null;
  }

  /** Is the standing body at (x, z) hidden behind a solid? */
  hiddenStanding(x: number, z: number): ManifestObstacle | null {
    const g = this.bodies.ground;
    return this.hidden(x, z, this.floor + g.yMin, this.floor + g.yMax);
  }

  /** Is the hover pose at (x, z), `alt` above the lift, hidden behind a solid? */
  hiddenHovering(x: number, z: number, alt: number): ManifestObstacle | null {
    const a = this.bodies.air;
    return a ? this.hidden(x, z, this.floor + a.yMin + alt, this.floor + a.yMax + alt) : null;
  }

  /** The standing body's height range from this floor (its paws a hair above the top it stands on). */
  private stand(): readonly [number, number] {
    const g = this.bodies.ground;
    return [this.floor + Math.max(FOOT_CLEAR, g.yMin), this.floor + g.yMax];
  }

  /**
   * A straight way: with the body's own box, that box swept along the way's direction (one rectangle from the start's
   * body to the end's: exact, the heading fixed while it travels); without one, or with no length to give it a heading,
   * the circle.
   */
  private sweep(x0: number, z0: number, x1: number, z1: number, body: BodyShape, ys: () => readonly [number, number], skip?: ReadonlySet<string>): ManifestObstacle | null {
    const b = body.box, dx = x1 - x0, dz = z1 - z0, d = Math.hypot(dx, dz);
    if (!b || d < NO_HEADING) return this.along(x0, z0, x1, z1, body.r, ys, skip);
    const h = Math.atan2(dx, dz), ax = dx / d, az = dz / d, bx = Math.cos(h), bz = -Math.sin(h);
    const cx = (x0 + x1) / 2 + ax * b.offAlong + bx * b.offAcross, cz = (z0 + z1) / 2 + az * b.offAlong + bz * b.offAcross;
    const [y0, y1] = ys();
    for (const o of this.world.solids) {
      if (skip?.has(o.id)) continue;
      const f = obstacleFootprint(o);
      if (!(y1 > f.y[0] + TOUCH_EPS && y0 < f.y[1] - TOUCH_EPS) || rectOverlap(o, cx, cz, h, b.along + d / 2, b.across) <= TOUCH_EPS) continue;
      // The body is inside both the box and the reach's circle: only a solid that meets both is met.
      if (b.reach === undefined || capsuleOverlap(o, x0, z0, x1, z1, b.reach) > TOUCH_EPS) return o;
    }
    return null;
  }

  private along(x0: number, z0: number, x1: number, z1: number, r: number, ys: () => readonly [number, number], skip?: ReadonlySet<string>): ManifestObstacle | null {
    const d = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.ceil(d / Math.max(1e-3, r * SAMPLE_PER_RADIUS)));
    const [y0, y1] = ys();
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const o = this.hit(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, r, y0, y1, skip);
      if (o) return o;
    }
    // Between two samples a circle can slip past a thin solid by up to 3% of its radius (the final pass, 2026-10-27: a
    // cruise leg passed a trunk at 0.239 against a 0.240 reach). Each solid is also tested where the path comes closest
    // to its centre: exact for a cylinder, and the sampled gap closed for a box.
    const dx = x1 - x0, dz = z1 - z0, len2 = dx * dx + dz * dz;
    for (const o of this.world.solids) {
      if (skip?.has(o.id)) continue;
      const c = obstacleFootprint(o), t = len2 > 0 ? Math.min(1, Math.max(0, ((c.x - x0) * dx + (c.z - z0) * dz) / len2)) : 0;
      if (overlaps(o, x0 + dx * t, z0 + dz * t, r, y0, y1)) return o;
    }
    return null;
  }
}
