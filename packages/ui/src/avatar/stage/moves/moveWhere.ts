/**
 * The move lane's one-line state, pure: where the companion is by NAME and what it is doing, never
 * a coordinate. The zone is a spot within reach on the surface it stands on, else that surface when it is not the
 * ground, else the ground's third it is over (`left`, `centre`, `right`: the same names the lane takes as places), or
 * `offstage` (wholly out: leaving or returning, it is still over a third). On the way somewhere it is over a third (the
 * surface it left is stale until it arrives). Holding a hover, it is the air over its third (`top_left`, `top`,
 * `top_right`: the air places). The activity is a short phrase from the state machine's reported mode.
 */
import { MOVE_NAME, type SceneThing } from '@nakama/contracts/body';

/** The ground's thirds, left to right (the registry's places and the state line's zones). */
export const THIRDS = ['left', 'centre', 'right'] as const;
/** The air over each third, left to right (the places it hovers at, and the zones while it holds there). */
export const AIR_THIRDS = ['top_left', 'top', 'top_right'] as const;
/** A spot is "here" within this horizontal distance of its position, metres. */
const SPOT_REACH_M = 0.25;
/** ...and within this height of the surface it stands on, metres (a spot on a top is not a spot under it). */
const SPOT_HEIGHT_M = 0.12;

/** The third of [lo, hi] that x is over (clamped: beyond an edge it is that edge's third). */
export function thirdOf(x: number, range: readonly [number, number] | null | undefined): (typeof THIRDS)[number] {
  if (!range || !(range[1] > range[0])) return 'centre';
  const i = Math.floor(((x - range[0]) / (range[1] - range[0])) * 3);
  return THIRDS[Math.min(2, Math.max(0, i))]!;
}
/** The centre of each third of [lo, hi]. */
export const thirdCentre = (i: number, range: readonly [number, number]): number => range[0] + ((range[1] - range[0]) * (i + 0.5)) / 3;

export interface ZoneInputs {
  onstage: boolean;
  /** Its swept body's centre, model units, and whether it is in the air. */
  at: { x: number; z: number; airborne: boolean };
  /** A route is under way (the surface it stood on is stale until it arrives). */
  travelling: boolean;
  metresPerUnit: number;
  standingOn: string;
  /** The height of the surface it stands on, stage metres. */
  surfaceY: number;
  spots: ReadonlyArray<{ id: string; pos: readonly number[] }>;
  /** The ground's walk x range, units (null: none). */
  walkX: readonly [number, number] | null;
  /** It holds a hover in the top band: the zone is the air over its third. */
  hovering?: boolean;
}

export function zoneOf(i: ZoneInputs): string {
  if (!i.onstage) return 'offstage';
  if (i.hovering) return AIR_THIRDS[THIRDS.indexOf(thirdOf(i.at.x, i.walkX))]!;
  if (!i.at.airborne && !i.travelling) {
    const mx = i.at.x * i.metresPerUnit, mz = i.at.z * i.metresPerUnit;
    const spot = i.spots.find((s) => MOVE_NAME.test(s.id) && Math.hypot(mx - (s.pos[0] ?? 0), mz - (s.pos[2] ?? 0)) <= SPOT_REACH_M && Math.abs((s.pos[1] ?? 0) - i.surfaceY) <= SPOT_HEIGHT_M);
    if (spot) return spot.id;
    if (i.standingOn !== 'ground' && MOVE_NAME.test(i.standingOn)) return i.standingOn;
  }
  return thirdOf(i.at.x, i.walkX);
}

const MODE_ACTIVITY: Readonly<Record<string, string>> = {
  interrupt: 'reacting', walk: 'walking', demo: 'walking', takeoff: 'taking off', hover: 'hovering', fly: 'flying',
  land: 'landing', touchdown: 'landing', fall: 'falling', turn: 'turning', fidget: 'fidgeting', edge: 'changing posture',
};

interface ActivityInputs {
  mode: string;
  posture: string;
  /** The reaction playing (its event), if any. */
  reacting: string | null;
  maneuver: string | null;
  travelling: boolean;
}

export function activityOf(i: ActivityInputs): string {
  if (i.reacting) return `reacting to ${i.reacting}`;
  if (i.maneuver) return `doing ${i.maneuver}`;
  const m = MODE_ACTIVITY[i.mode];
  if (m) return m;
  if (i.travelling) return 'travelling';
  if (i.mode === 'rest') return `resting (${i.posture.replace(/_/g, ' ')})`;
  return 'resting';
}

/**
 * The scene list: what is in the scene, by name, read off the world manifest the stage holds (its
 * `perches` and `obstacles`, the streamer's rectangle already applied): the floor, then each perch (it lands there), then
 * each object (it does not). A later object (a ball, an OBS scene object) is one more manifest entry, never a new mechanism.
 */
export function sceneList(world: { perches?: ReadonlyArray<{ id: string }>; obstacles?: ReadonlyArray<{ id: string }> } | null): SceneThing[] {
  const named = (id: string) => MOVE_NAME.test(id);
  return [
    { name: 'floor', kind: 'floor', lands: true },
    ...(world?.perches ?? []).filter((p) => named(p.id)).map((p): SceneThing => ({ name: p.id, kind: 'perch', lands: true })),
    ...(world?.obstacles ?? []).filter((o) => named(o.id)).map((o): SceneThing => ({ name: o.id, kind: 'object', lands: false })),
  ];
}
