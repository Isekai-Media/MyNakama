/** Authored maneuvers: clip attitude, engine travel, one cached conservative body. No scene mutation. */
import { Quaternion, Vector3 } from 'three';
import type { Flight } from './flight.ts';
import type { StageFrame } from '../../stage/space/frame.ts';
import type { SolidField } from '../solids.ts';
import { headingOffset, smooth } from '../tracks.ts';
import type { ManeuverClip } from '@nakama/contracts/avatar';

/** The authored maneuvers the wire names, in one list (the actor's admission and the move registry read it). */
export const MANEUVER_CLIPS = ['fly_roll', 'fly_flip'] as const satisfies readonly ManeuverClip[];
export const isManeuverClip = (clip: string): clip is ManeuverClip => (MANEUVER_CLIPS as readonly string[]).includes(clip);
export type ManeuverResult = { ok: true } | { ok: false; reason: 'unknown-clip' | 'busy' | 'no-room' | 'clearance' };
interface JetVector { x: number; y: number; z: number }
interface JetKey { time: number; rotation: readonly [number, number, number, number] }
interface JetBody { center: JetVector; radius: number }
export interface JetMotion {
  clip: ManeuverClip;
  duration: number;
  keys: readonly JetKey[];
  body: JetBody;
}
interface JetPoint extends JetVector { time: number }
export interface JetPlan {
  /** Landing surface relative to the floor at takeoff; the navigator folds it into stand height. */
  landing?: number;
  motion: JetMotion;
  cruise: string;
  heading: number;
  exitHeading: number;
  speed: number;
  entry: number;
  exit: number;
  brake: number;
  duration: number;
  points: readonly JetPoint[];
}
const JET_SAMPLE_SECONDS = 1 / 120;
const EPS = 1e-7;

const SEARCH_HEADINGS = 24, SEARCH_DIVISIONS = 8;

/** Bounded search: fit each heading's path to camera half-spaces, then sample the available room, nearest first. */
export function* jetCandidates(motion: JetMotion, flight: Flight, frame: StageFrame, from: JetVector & { heading: number }, floor: number, depth: readonly [number, number], minimumY: number): Generator<JetPlan> {
  if (!flight.cruise) return;
  const b = motion.body, t = Math.tan(frame.fovDeg * Math.PI / 360), k = t * frame.sizePx.widthPx / frame.sizePx.heightPx;
  const top = t - frame.ceilingPx / (frame.distance * frame.pxPerUnit);
  const positions = (lo: number, hi: number, preferred: number) => [...new Set([Math.max(lo, Math.min(hi, preferred)), ...Array.from({ length: SEARCH_DIVISIONS + 1 }, (_, i) => lo + (hi - lo) * i / SEARCH_DIVISIONS)])].sort((a, c) => Math.abs(a - preferred) - Math.abs(c - preferred));
  const headings = [...new Set([from.heading, Math.PI / 2, -Math.PI / 2, ...Array.from({ length: SEARCH_HEADINGS }, (_, i) => i * 2 * Math.PI / SEARCH_HEADINGS)])];
  for (const heading of headings) {
    const base = planJet(motion, flight.cruise.clip, { x: 0, y: 0, z: 0 }, heading, flight.cruise.speed, flight.fades.fly, flight.fades.fly, flight.fades.hover);
    const offset = headingOffset(b.center, heading), end = base.points[base.points.length - 1]!;
    const dz = base.points.map((p) => p.z), zlo = depth[0] - Math.min(...dz), zhi = depth[1] - Math.max(...dz);
    if (zlo > zhi + EPS) continue;
    for (const z of positions(zlo, zhi, from.z)) {
      let xlo = Math.max(flight.landBounds.x[0], flight.landBounds.x[0] - end.x), xhi = Math.min(flight.landBounds.x[1], flight.landBounds.x[1] - end.x);
      let ylo = Math.max(minimumY, flight.bounds.y[0] - flight.lift - floor), yhi = flight.bounds.y[1] - flight.lift - floor;
      for (const p of base.points) {
        const d = frame.distance - z - p.z - offset.z;
        xlo = Math.max(xlo, -d * k + b.radius * Math.hypot(1, k) - p.x - offset.x);
        xhi = Math.min(xhi, d * k - b.radius * Math.hypot(1, k) - p.x - offset.x);
        ylo = Math.max(ylo, frame.cameraY - d * t + b.radius * Math.hypot(1, t) - floor - b.center.y);
        yhi = Math.min(yhi, frame.cameraY + d * top - b.radius * Math.hypot(1, top) - floor - b.center.y);
      }
      if (xlo > xhi + EPS || ylo > yhi + EPS) continue;
      for (const x of positions(xlo, xhi, from.x)) for (const y of positions(ylo, yhi, from.y)) {
        yield { ...base, points: base.points.map((p) => ({ time: p.time, x: p.x + x, y, z: p.z + z })) };
      }
    }
  }
}

function jetRotation(keys: readonly JetKey[], time: number): Quaternion {
  let lo = 0, hi = keys.length - 1;
  while (lo < hi) { const m = Math.ceil((lo + hi) / 2); if (keys[m]!.time <= time) lo = m; else hi = m - 1; }
  const a = keys[lo]!, b = keys[Math.min(lo + 1, keys.length - 1)]!;
  const q = new Quaternion().fromArray(a.rotation);
  return a === b ? q : q.slerp(new Quaternion().fromArray(b.rotation), Math.max(0, Math.min(1, (time - a.time) / (b.time - a.time))));
}

/** Projection keeps the horizontal component of cruise velocity; at a vertical nose it reaches zero continuously. */
export function jetNose(motion: JetMotion, time: number): JetVector {
  return new Vector3(0, 0, 1).applyQuaternion(jetRotation(motion.keys, time));
}

/** Root translation is replaced with the cruise baseline. This is the carrier's pivot compensation, not another rotation. */
export function jetPivotOffset(pivotFromRoot: JetVector, attitude: Quaternion): Vector3 {
  const p = new Vector3(pivotFromRoot.x, pivotFromRoot.y, pivotFromRoot.z);
  return p.clone().sub(p.applyQuaternion(attitude));
}

export function planJet(motion: JetMotion, cruise: string, start: JetVector, heading: number, speed: number, entry: number, exit: number, brake: number): JetPlan {
  if (![start.x, start.y, start.z, heading].every(Number.isFinite) || ![motion.duration, motion.body.radius, speed, entry, exit, brake].every((v) => Number.isFinite(v) && v > 0)
    || motion.keys.length < 2 || motion.keys.some((k, i) => !Number.isFinite(k.time) || !k.rotation.every(Number.isFinite) || (i > 0 && k.time <= motion.keys[i - 1]!.time))) throw new Error('invalid maneuver reservation');
  const duration = entry + motion.duration + exit + brake;
  const endNose = jetNose(motion, motion.duration);
  const exitHeading = heading + Math.atan2(endNose.x, endNose.z);
  const points: JetPoint[] = [{ ...start, time: 0 }];
  const cuts = [0, entry, entry + motion.duration, entry + motion.duration + exit, duration];
  let x = start.x, z = start.z;
  for (let section = 0; section < cuts.length - 1; section++) {
    const a = cuts[section]!, b = cuts[section + 1]!, count = Math.max(1, Math.ceil((b - a) / JET_SAMPLE_SECONDS));
    for (let i = 1; i <= count; i++) {
      const t0 = a + (b - a) * (i - 1) / count, time = a + (b - a) * i / count, mid = (t0 + time) / 2;
      const nose = jetNose(motion, Math.max(0, Math.min(motion.duration, mid - entry)));
      const gain = section === 0 ? smooth(mid / entry) : section === 3 ? 1 - smooth((mid - cuts[3]!) / brake) : 1;
      const v = headingOffset(nose, heading);
      x += v.x * speed * gain * (time - t0); z += v.z * speed * gain * (time - t0);
      points.push({ x, y: start.y, z, time });
    }
  }
  return { motion, cruise, heading, exitHeading, speed, entry, exit, brake, duration, points };
}

export function jetAt(plan: JetPlan, time: number): JetPoint {
  const points = plan.points;
  let lo = 0, hi = points.length - 1;
  while (lo < hi) { const m = Math.ceil((lo + hi) / 2); if (points[m]!.time <= time) lo = m; else hi = m - 1; }
  const a = points[lo]!, b = points[Math.min(lo + 1, points.length - 1)]!;
  const u = a === b ? 0 : Math.max(0, Math.min(1, (time - a.time) / (b.time - a.time)));
  return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, z: a.z + (b.z - a.z) * u, time };
}

/** Clearance changed: decelerate the remaining nose-follow path, then finish the authored attitude in place. */
export function brakeJet(plan: JetPlan, time: number): JetPlan {
  const first = jetAt(plan, time), points: JetPoint[] = [first];
  let last = first, x = first.x, z = first.z;
  for (const p of plan.points.filter((p) => p.time > time)) {
    const mid = (last.time + p.time) / 2;
    const u = Math.max(0, Math.min(1, (mid - time) / plan.brake)), gain = 1 - smooth(u);
    x += (p.x - last.x) * gain; z += (p.z - last.z) * gain;
    points.push({ time: p.time, x, y: first.y, z }); last = p;
  }
  return { ...plan, points };
}

/** A sphere against the exact camera planes. The bound covers all orientations and blended skeleton poses. */
function jetFitsFrame(body: JetBody, point: JetVector, heading: number, floor: number, frame: StageFrame): boolean {
  const c = headingOffset(body.center, heading), x = point.x + c.x, z = point.z + c.z;
  const y = floor + point.y + body.center.y, r = body.radius;
  const depth = frame.distance - z, t = Math.tan(frame.fovDeg * Math.PI / 360), k = t * frame.sizePx.widthPx / frame.sizePx.heightPx;
  const top = t - frame.ceilingPx / (frame.distance * frame.pxPerUnit);
  return depth > r + EPS && Math.abs(x) + r * Math.hypot(1, k) <= depth * k + EPS
    && y - frame.cameraY + r * Math.hypot(1, top) <= depth * top + EPS
    && frame.cameraY - y + r * Math.hypot(1, t) <= depth * t + EPS;
}

/** Each linear path segment is enclosed by its midpoint sphere enlarged by half the segment length. */
export function checkJet(plan: JetPlan, frame: StageFrame, solids: SolidField | null, floor: number, depth: readonly [number, number], fromTime = 0): ManeuverResult {
  const body = plan.motion.body, offset = headingOffset(body.center, plan.heading);
  const points = [jetAt(plan, fromTime), ...plan.points.filter((p) => p.time > fromTime)];
  for (const p of points) {
    if (p.z < depth[0] - EPS || p.z > depth[1] + EPS || !jetFitsFrame(body, p, plan.heading, floor, frame)) return { ok: false, reason: 'no-room' };
  }
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!, b = points[Math.min(i + 1, points.length - 1)]!;
    const x = (a.x + b.x) / 2 + offset.x, z = (a.z + b.z) / 2 + offset.z;
    const radius = body.radius + Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / 2;
    const y = floor + (a.y + b.y) / 2 + body.center.y;
    if (solids?.hit(x, z, radius, y - radius, y + radius)) return { ok: false, reason: 'clearance' };
  }
  return { ok: true };
}
