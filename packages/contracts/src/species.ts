import type { COMPANION_MANIFEST_VERSION } from './companion.js';

/**
 * A companion species package as the app lists and describes it.
 */
export interface SpeciesSnapshot {
  species: SpeciesInfo[];
  /** The companion's species id (the chosen one, or the first installed); null when none is. */
  chosen: string | null;
  /** Companion packages installed without their model, so a client can name why none is installed (an older daemon omits it). */
  missing?: MissingModel[];
}

interface SpeciesBirth {
  /** Library paths of the egg's four stages. */
  egg: string[];
  hatchMs: number | null;
}
export interface SpeciesInfo {
  /** The creature id (the package's stable id). */
  id: string;
  /** The prop folder that holds it. */
  propId: string;
  /** Its display name, from its own prop.json. */
  name: string;
  family: string | null;
  /** What the creature is, in its package's own word (`creature.kind`); absent when the package names none. */
  kind?: string;
  birth: SpeciesBirth | null;
  /** Library path of the package's thumb.png, when it ships one. */
  thumbRel: string | null;
  /** One plain line for the picker: the package's own `description`, else its family's line, else none. */
  description: string | null;
  /** Present (2) when the entry is a manifest v2 companion; absent for a species package. */
  manifest?: typeof COMPANION_MANIFEST_VERSION;
  /** Library path of that companion's companion.json (`companions/<family folder>/<id folder>/companion.json`), built from the folder, never the manifest's `family` word. */
  manifestRel?: string;
}
/** A companion package installed without its model (NAK-LOAD-001): named by its folder and its own name. */
export interface MissingModel {
  propId: string;
  name: string;
}

/** A loop it stays in, a one-shot it plays, or a change from one posture to another (`x_to_y`). */
export type MovementKind = 'stay' | 'move' | 'change';
export interface SpeciesMovement {
  name: string;
  kind: MovementKind;
  loop: boolean;
}
interface SpeciesModel {
  /** The model file's name inside the package. */
  file: string;
  bytes: number | null;
  rig: string | null;
  bodyLengthM: number | null;
  /** Its standing height on the stage, in stage pixels (the STAGE contract's `heightPx`, set once). */
  heightPx: number | null;
}
/** A voice or an effect the package offers. */
interface SpeciesOffer {
  id: string;
  label: string;
}
export interface SpeciesDetail extends SpeciesInfo {
  model: SpeciesModel;
  movements: SpeciesMovement[];
  defaultClip: string | null;
  voices: SpeciesOffer[];
  effects: SpeciesOffer[];
}
