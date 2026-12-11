/**
 * The ball's physics: a small sphere integrator, pure, in the world's metres (y up), from the manifest's
 * `props[].physics` (the world's tuning). No physics library: a ball on surfaces needs only this.
 * - In the air: gravity; it lands on the highest surface under it, bouncing back up at `bounce` times its speed (the
 *   restitution law: rebound heights fall by bounce^2) until a rebound would rise under REST_BOUNCE_M, then it settles.
 * - On a surface: it rolls, slowed at a constant `rollingResistance` times g, until it stops; off a surface's edge it falls.
 * - The frame's sides (`walls`, the room the stage shows) are walls it rebounds off at `bounce`: it never leaves play.
 * - Stopped on a surface, it sleeps: a step does nothing and reports no motion (the governor draws no frame for it).
 * `friction` is the grip that makes a nudge roll at once (no skating); a rolling sphere here never skates, so it is
 * read but not needed by the integrator.
 */
interface BallPhysics { massKg: number; radiusM: number; bounce: number; friction: number; rollingResistance?: number }
export interface Vec3 { x: number; y: number; z: number }
/** Where the ball can be: the top of the surface under a point (metres, at or below `below`), and the frame's sides. */
export interface BallWorld { supportAt(x: number, z: number, below: number): number; walls: { x: [number, number]; z: [number, number] } }

const G = 9.81;
/** A rebound that would rise less than this (metres) settles instead (no endless micro-bounces). */
const REST_BOUNCE_M = 0.01;
const REST_BOUNCE_V = Math.sqrt(2 * G * REST_BOUNCE_M);
const EPS = 1e-6;

/** The roll a nudge starts: the companion's impulse (N s) over the ball's mass. */
export const nudgeSpeed = (impulseNs: number, p: BallPhysics): number => impulseNs / p.massKg;

export class BallBody {
  readonly pos: Vec3;
  readonly vel: Vec3 = { x: 0, y: 0, z: 0 };
  /** The roll of the last step: an axis in the ground plane and an angle (radians), for the renderer to turn it by. */
  readonly roll = { axisX: 0, axisZ: 0, angle: 0 };
  private sleeping = true;

  constructor(readonly physics: BallPhysics, at: Vec3) { this.pos = { ...at }; }

  get asleep(): boolean { return this.sleeping; }
  get speed(): number { return Math.hypot(this.vel.x, this.vel.y, this.vel.z); }
  wake(): void { this.sleeping = false; }

  /** A nudge: a roll at `speed` (m/s) along a direction in the ground plane. */
  nudge(dir: { x: number; z: number }, speed: number): void {
    const n = Math.hypot(dir.x, dir.z) || 1;
    this.vel.x = (dir.x / n) * speed;
    this.vel.z = (dir.z / n) * speed;
    this.sleeping = false;
  }

  /** One step; true when the ball moved. Asleep: nothing. */
  step(dt: number, w: BallWorld): boolean {
    if (this.sleeping) return false;
    const p = this.pos, v = this.vel, r = this.physics.radiusM, e = this.physics.bounce;
    const x0 = p.x, z0 = p.z;
    const support = w.supportAt(p.x, p.z, p.y - r + EPS);
    const airborne = p.y - r > support + EPS || v.y > 0;
    if (airborne) {
      v.y -= G * dt;
      p.x += v.x * dt; p.y += v.y * dt; p.z += v.z * dt;
      const under = w.supportAt(p.x, p.z, p.y - r - v.y * dt + EPS);
      if (p.y - r <= under) {
        p.y = under + r;
        v.y = -v.y > REST_BOUNCE_V ? -v.y * e : 0; // a bounce, or it settles
      }
    } else {
      p.y = support + r;
      v.y = 0;
      const speed = Math.hypot(v.x, v.z), slow = (this.physics.rollingResistance ?? 0) * G * dt;
      if (speed <= slow) { v.x = 0; v.z = 0; } else { v.x *= (speed - slow) / speed; v.z *= (speed - slow) / speed; }
      p.x += v.x * dt; p.z += v.z * dt;
    }
    // The frame's sides: it rebounds inward (never leaves play).
    const [x0w, x1w] = w.walls.x, [z0w, z1w] = w.walls.z;
    if (p.x - r < x0w) { p.x = x0w + r; v.x = Math.abs(v.x) * e; }
    if (p.x + r > x1w) { p.x = x1w - r; v.x = -Math.abs(v.x) * e; }
    if (p.z - r < z0w) { p.z = z0w + r; v.z = Math.abs(v.z) * e; }
    if (p.z + r > z1w) { p.z = z1w - r; v.z = -Math.abs(v.z) * e; }
    const dx = p.x - x0, dz = p.z - z0, d = Math.hypot(dx, dz);
    // Rolling without slipping: about the ground-plane axis across the motion (up x direction), by distance / radius.
    if (d > 0) { this.roll.axisX = dz / d; this.roll.axisZ = -dx / d; this.roll.angle = d / r; } else this.roll.angle = 0;
    const resting = v.x === 0 && v.z === 0 && v.y === 0 && p.y - r <= w.supportAt(p.x, p.z, p.y - r + EPS) + EPS;
    if (resting) this.sleeping = true;
    return true;
  }
}
