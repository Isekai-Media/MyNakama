import { COMPANION_MANIFEST_VERSION } from '@nakama/contracts/companion';
import { currentCompanionId } from '@nakama/contracts/companionIds';
import type { SpeciesInfo } from '../api/species.ts';

/** Which companion is in use, and which are installed (`GET /api/species`). Since port S10, Part A, every one the
 *  daemon lists is a manifest v2 companion: a folder under `companions/`, in no prop folder, named by its own id. */
interface SpeciesChoice {
  chosen: string | null;
  installed: readonly SpeciesInfo[];
}

/** `companions/<family folder>/<id>/companion.json`: two plain folder names, as the daemon builds it. */
const MANIFEST_REL = /^companions\/[a-z0-9][a-z0-9_-]*\/[a-z0-9][a-z0-9_-]*\/companion\.json$/i;

/** A companion's `companion.json` as a library path, as the daemon names it (`SpeciesInfo.manifestRel`); null for an
 *  entry whose manifest version this build does not draw, and for a path that is not one inside the companions folder
 *  (it is never made into a link). The type check stays: the value arrives over the wire. */
export function companionManifestRel(species: SpeciesInfo | null | undefined): string | null {
  const rel: unknown = species?.manifest === COMPANION_MANIFEST_VERSION ? species.manifestRel : null;
  return typeof rel === 'string' && MANIFEST_REL.test(rel) ? rel : null;
}

/**
 * The scene's props with the companion in use as its companion: a companion the scene saved is swapped for the one in
 * use (two become one), every other prop stays. A standalone stage (no humanoid model) whose scene has no companion gets
 * the one in use; a humanoid persona's scene is left as it is. A companion goes by its own id, so the one in use is on the
 * scene once whatever the saved scene held.
 *
 * `retired` are the prop folders of the old species packages still in the library (port S10, Part A; a scene saved
 * before still names one): each counts as the companion the scene had, and is never left on the scene, in use or not.
 */
export function companionProps(saved: readonly string[], choice: SpeciesChoice | null, standalone: boolean, retired: readonly string[] = []): string[] {
  // A scene saved before the companion home names the companion by its old id: read as the current one.
  const props = saved.map((p) => currentCompanionId(p));
  const chosen = choice?.installed.find((s) => s.id === currentCompanionId(choice.chosen));
  const companions = new Set([...(choice?.installed ?? []).map((s) => s.id), ...retired]);
  const kept = props.filter((p) => !retired.includes(p));
  if (!chosen) return kept;
  const others = props.filter((p) => !companions.has(p));
  const hadCompanion = others.length !== props.length;
  return hadCompanion || standalone ? [chosen.id, ...others] : others;
}

/** The egg a companion ships (four stills, as asset URLs), or null to keep the placeholder. */
export function birthStills(
  species: Pick<SpeciesInfo, 'birth'> | null | undefined,
  assetUrl: (rel: string) => string,
): { stills: string[]; hatchMs: number | null } | null {
  if (!species?.birth) return null;
  return { stills: species.birth.egg.map(assetUrl), hatchMs: species.birth.hatchMs };
}
