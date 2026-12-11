/**
 * Pure helpers for the fourth-wall attention behavior (s-fourth-wall): the avatar lives
 * in-world (facing into the scene, wandering / AutoAI) but BREAKS character on a real
 * viewer event — turning the body + gaze to the camera — then returns to living. No
 * three.js / DOM, so the angle math is unit-testable headlessly.
 */

/**
 * Step `current` yaw toward `target` by at most `maxDelta` radians along the SHORTEST arc
 * (correct across the ±π wrap). Returns the new yaw, snapping exactly to `target` once it
 * is within `maxDelta` — so an eased turn-to-camera always settles cleanly.
 */
export function stepTowardAngle(current: number, target: number, maxDelta: number): number {
  let d = target - current;
  d = Math.atan2(Math.sin(d), Math.cos(d)); // shortest signed delta in [-π, π]
  if (Math.abs(d) <= maxDelta) return target;
  return current + Math.sign(d) * maxDelta;
}

/**
 * Is `name` an authored EMOTIONAL face expression (joy/anger/sadness/surprise + the
 * FLAG-H `<emotion>_<word>` ladder), as opposed to a mouth viseme (aa/ih/ou/ee/oh), the
 * blink shapes, the look_* gaze morphs, or neutral? Only emotional faces suppress the
 * engine's procedural blink (FLAG-A) — visemes and the engine's own blink/look drivers
 * must never trip it, or the avatar would freeze its lids while merely speaking.
 */
export function isEmotionExpression(name: string): boolean {
  const n = name.toLowerCase();
  if (/blink/.test(n) || n.startsWith('look') || n === 'neutral') return false;
  return !['aa', 'ih', 'ou', 'ee', 'oh'].includes(n);
}
