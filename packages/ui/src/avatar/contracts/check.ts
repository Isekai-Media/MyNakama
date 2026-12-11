/** Small, shared shape checks for the contract validators. Every validator returns all its errors, never just the first. */

export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const named = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
export const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
export const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);

/** `[min, max]` of finite numbers with min <= max. */
export const isRange = (v: unknown): v is [number, number] => Array.isArray(v) && v.length === 2 && finite(v[0]) && finite(v[1]) && v[0] <= v[1];

/** A range inside `[lo, hi]` that holds `must` (e.g. 0 for a joint limit, 1 for a speed factor). */
export const rangeWithin = (v: unknown, lo: number, hi: number, must: number): v is [number, number] =>
  isRange(v) && v[0] >= lo && v[1] <= hi && v[0] <= must && must <= v[1];

export const isVec3 = (v: unknown): v is [number, number, number] => Array.isArray(v) && v.length === 3 && v.every(finite);

export const within = (x: number, [lo, hi]: readonly [number, number]): boolean => x >= lo && x <= hi;
