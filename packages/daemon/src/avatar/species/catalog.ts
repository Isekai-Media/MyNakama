/**
 * What is left of the old species packages (port S10, Part A): a species package was a companion prop folder
 * (`library/props/<prop>/`, whose `prop.json` says `category: "companion"` and names a creature card). It is no longer
 * listed, chosen or described; the companions are the manifest v2 folders (`companions.ts`).
 *
 * The one read kept is the boot's check for such a folder without its model (NAK-LOAD-001, `missingModels.ts`,
 * wired in `index.ts`), because the folder is still in the library and the old reader can still be handed it. It
 * goes with the old prop folder and the old reader in Part B.
 */
import type { MissingModel } from '@nakama/contracts/species';

const COMPANION_CATEGORY = 'companion';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A prop folder as the library holds it, read whether or not its model is there (`listPropPackages`). */
export interface PropPackage {
  id: string;
  hasModel: boolean;
  meta: Record<string, unknown>;
}

/** An old species package's prop.json: the companion category and a creature with an id. */
function isCompanion(meta: Record<string, unknown>): boolean {
  const creature = meta.creature;
  return meta.category === COMPANION_CATEGORY && isObj(creature) && typeof creature.id === 'string' && creature.id.length > 0;
}

/** The old species packages that cannot be drawn: a creature card with no model beside it. */
export function companionsWithoutModel(packages: readonly PropPackage[]): MissingModel[] {
  return packages
    .filter((p) => !p.hasModel && isCompanion(p.meta))
    .map((p) => ({ propId: p.id, name: typeof p.meta.name === 'string' && p.meta.name ? p.meta.name : p.id }))
    .sort((a, b) => a.propId.localeCompare(b.propId));
}
