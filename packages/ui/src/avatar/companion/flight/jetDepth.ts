/** A missing requested band inherits the stage. A disjoint band never does. Applies to every energy. */
export function flightDepthIntersection(stage: readonly [number, number], requested?: readonly [number, number] | null): [number, number] | null {
  if (![...stage, ...(requested ?? [])].every(Number.isFinite) || stage[0] > stage[1] || (requested && requested[0] > requested[1])) return null;
  const lo = Math.max(stage[0], requested?.[0] ?? -Infinity), hi = Math.min(stage[1], requested?.[1] ?? Infinity);
  return lo <= hi ? [lo, hi] : null;
}

export function validFlightTarget(x: number, height: number, z?: number): boolean {
  return Number.isFinite(x) && Number.isFinite(height) && height >= 0 && (z === undefined || Number.isFinite(z));
}
