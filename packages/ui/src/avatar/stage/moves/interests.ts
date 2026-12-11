/**
 * What there is to look at (the idle gaze, gaze/idleGaze.ts; part 2, E3). In a world: its props (a ball
 * where it is now), its perches, its spots and its air objects, from the manifest's metres into the companion's units
 * around the anchor (the world stands on the feet line, as the stage places it). On a bare stage (no world): the ground
 * and the air ahead of it on either side. Only what is in front of it (within `reachDeg` of its facing: the head turns
 * toward the rest as far as it reaches, and something behind it would not move the head at all) and not at its own feet.
 * Pure.
 */
import type { WorldManifest } from '../../contracts/world.ts';
import type { Interest } from '../../gaze/idleGaze.ts';
import type { Point } from '../../gaze/gazeTargets.ts';
import { headingOffset } from '../../companion/tracks.ts';

/** The widest an idle look goes from its facing, degrees (the gaze drops what is far beyond its reach). */
export const IDLE_REACH_DEG = 100;
/** Nearer than this share of its standing height (its own feet, its own body) is nothing to look at. */
const TOO_NEAR = 0.3;
/** A bare stage's points: beside it (standing heights to the side), ahead of it, and how high the air ones are. */
const BARE = { side: 1.3, ahead: 0.8, airSide: 1, airAhead: 0.5, airUp: 1.2 } as const;

interface InterestBody {
  /** Where it stands and faces (heading 0 faces +z, the viewer), around the anchor. */
  x: number; z: number; heading: number;
  head: Point;
  standingHeight: number;
  /** The feet line's height around the anchor (the world stands on it). */
  feetY: number;
}

export function interestsAround(o: { world: WorldManifest | null; balls: ReadonlyArray<{ id: string; pos: Point }>; metresPerUnit: number; body: InterestBody; reachDeg?: number }): Interest[] {
  const b = o.body, upm = 1 / (o.metresPerUnit || 1);
  const fromWorld = (id: string, [x, y, z]: readonly number[]): Interest => ({ id, at: { x: x! * upm, y: b.feetY + y! * upm, z: z! * upm } });
  const all: Interest[] = [];
  const w = o.world;
  if (w) {
    for (const p of w.props ?? []) {
      const ball = o.balls.find((q) => q.id === p.id);
      all.push(ball ? fromWorld(p.id, [ball.pos.x, ball.pos.y, ball.pos.z]) : fromWorld(p.id, p.pos));
    }
    for (const p of w.perches ?? []) all.push(fromWorld(p.id, [(p.x[0] + p.x[1]) / 2, p.y, (p.z[0] + p.z[1]) / 2]));
    for (const s of (w as { spots?: Array<{ id: string; pos: [number, number, number] }> }).spots ?? []) all.push(fromWorld(s.id, s.pos));
    for (const a of w.airObjects ?? []) all.push(fromWorld(a.id, a.center));
  } else {
    const h = b.standingHeight;
    const at = (side: number, ahead: number, y: number): Point => { const d = headingOffset({ x: side * h, z: ahead * h }, b.heading); return { x: b.x + d.x, y, z: b.z + d.z }; };
    all.push(
      { id: 'the ground to one side', at: at(-BARE.side, BARE.ahead, b.feetY) },
      { id: 'the ground to the other side', at: at(BARE.side, BARE.ahead, b.feetY) },
      { id: 'the air to one side', at: at(-BARE.airSide, BARE.airAhead, b.head.y + BARE.airUp * h) },
      { id: 'the air to the other side', at: at(BARE.airSide, BARE.airAhead, b.head.y + BARE.airUp * h) },
    );
  }
  const reach = ((o.reachDeg ?? IDLE_REACH_DEG) * Math.PI) / 180, fx = Math.sin(b.heading), fz = Math.cos(b.heading);
  return all.filter(({ at }) => {
    const dx = at.x - b.x, dz = at.z - b.z;
    if (Math.hypot(dx, dz) + Math.abs(at.y - b.head.y) <= TOO_NEAR * b.standingHeight) return false;
    return Math.abs(Math.atan2(fx * dz - fz * dx, fx * dx + fz * dz)) <= reach + 1e-9;
  });
}
