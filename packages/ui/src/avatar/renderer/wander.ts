/**
 * Pure wander/roam decision helpers (no three.js / DOM) — unit-testable headlessly.
 * The renderer gathers candidate destinations (random reachable points, world POIs,
 * prop affordance anchors); this module picks WHERE to go (weighted, anti-repeat) and
 * HOW LONG to dwell, so the default "always alive" avatar roams + visits things instead
 * of walk → idle → walk → idle. (s-wander-director)
 */

export interface WanderCandidate {
  kind: 'roam' | 'poi' | 'prop';
  /** destination on the floor plane (metres). */
  x: number;
  z: number;
  /** arrival facing (engine yaw, RADIANS); undefined → face the viewer. */
  facing?: number;
  /** arrival action/group name (POI/prop); undefined → settle into idle + ambient fidgets. */
  clip?: string;
  /** stable id (`poi:<id>` / `prop:<id>:<anchor>`) for anti-repeat; roam has none. */
  ref?: string;
}

interface WanderWeights {
  roam?: number;
  poi?: number;
  prop?: number;
}

/**
 * Pick a wander destination: weight POIs/props above plain roam (so the avatar visits
 * interesting spots) while still roaming, and SKIP the immediately-previous ref when an
 * alternative exists (so it doesn't ping-pong the same chair). Pure — rng injected.
 */
export function pickDestination(
  candidates: WanderCandidate[],
  lastRef: string | undefined,
  rng: () => number,
  weights: WanderWeights = {},
): WanderCandidate | null {
  if (!candidates.length) return null;
  const w = { roam: weights.roam ?? 1, poi: weights.poi ?? 3, prop: weights.prop ?? 3 };
  let pool = candidates;
  if (lastRef != null) {
    const alt = candidates.filter((c) => c.ref !== lastRef);
    if (alt.length) pool = alt;
  }
  const weightOf = (c: WanderCandidate) => Math.max(0, w[c.kind] ?? 1);
  const total = pool.reduce((s, c) => s + weightOf(c), 0);
  if (total <= 0) return pool[0] ?? null;
  let roll = rng() * total;
  for (const c of pool) {
    roll -= weightOf(c);
    if (roll <= 0) return c;
  }
  return pool[pool.length - 1] ?? null;
}

/**
 * Varied dwell (ms) before the next wander/ambient beat — mostly short, occasionally a
 * long settle — so the cadence reads organic, not a fixed metronome. Pure.
 */
export function nextDwellMs(
  rng: () => number,
  opts: { minMs?: number; maxMs?: number; longChance?: number; longMaxMs?: number } = {},
): number {
  const minMs = opts.minMs ?? 7000;
  const maxMs = opts.maxMs ?? 15000;
  const longChance = opts.longChance ?? 0.18;
  const longMaxMs = opts.longMaxMs ?? 28000;
  if (rng() < longChance) return maxMs + rng() * (longMaxMs - maxMs);
  return minMs + rng() * (maxMs - minMs);
}
