/**
 * The companions' old ids, and the ids they have now (2026-12-07, the companion home: `library/companions/`).
 *
 * Before that day the shipped companions were `winged-quadruped/dragon-upgraded` and `ground-quadruped/darkfox`; they
 * are `winged-quadruped/dragon` and `ground-quadruped/fox` now. A user's saved setting, persona scene or thread may
 * still name an old id. This is the ONE map: it is applied when such a value is READ, and a user's file on disk is
 * never rewritten for it. Ids not in the map pass through unchanged.
 *
 * Clip-set ids (`animationSet.id`, hashed with the clips) are not companion ids and are not in this map.
 */

/** Old companion id → current companion id. */
export const RENAMED_COMPANION_IDS: Readonly<Record<string, string>> = Object.freeze({
  'dragon-upgraded': 'dragon',
  darkfox: 'fox',
});

/** Old family-qualified companion folder → current one (`<family>/<id>`, as under `companions/`). */
export const RENAMED_COMPANION_RELS: Readonly<Record<string, string>> = Object.freeze({
  'winged-quadruped/dragon-upgraded': 'winged-quadruped/dragon',
  'ground-quadruped/darkfox': 'ground-quadruped/fox',
});

const own = (map: Readonly<Record<string, string>>, key: string): string | undefined =>
  Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;

/** The current id for a saved companion id; any other value (null, an unknown id) comes back as it was given. */
export function currentCompanionId<T extends string | null | undefined>(id: T): T | string {
  return typeof id === 'string' ? own(RENAMED_COMPANION_IDS, id) ?? id : id;
}

/**
 * The current library path for a saved companion path: `<family>/<id>` or `companions/<family>/<id>/…` with an old
 * family-qualified folder has it replaced; any other path comes back unchanged.
 */
export function currentCompanionRel(rel: string): string {
  const m = /^(companions\/)?([^/]+\/[^/]+)(\/.*)?$/.exec(rel);
  if (!m) return rel;
  const next = own(RENAMED_COMPANION_RELS, m[2]!);
  return next ? `${m[1] ?? ''}${next}${m[3] ?? ''}` : rel;
}
