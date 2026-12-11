/**
 * The companion's saved scene (a persona's `avatar.scene`: world, atmosphere, props, camera,
 * grounding FX) turned into render commands. Shared by the OBS overlay and the desktop presenter.
 */
import {
  avatarAssetUrl,
  getAvatarProps,
  getAvatarWorlds,
  placeProps,
  type AvatarCommand,
  type LibraryProp,
  type SceneSlot,
} from '../api/avatar.ts';
import { BUILTIN_ATMOSPHERES } from '../avatar/atmospheres.ts';
import { getSpecies, type SpeciesInfo } from '../api/species.ts';
import { companionManifestRel, companionProps } from '../lib/species.ts';

/** The library's category for a prop folder that is an old species package (the old D3, `props/d3/`). */
const COMPANION_CATEGORY = 'companion';

/** The companion as the scene places it (port S8, Part B): it sits in no prop folder, so the library does not list
 *  it. It goes on the scene as ONE item under its own id, whose `creatureUrl` is its `companion.json` through the
 *  library's asset route: the renderer loads a companion from that link (its model and clips are files the manifest
 *  names) and takes only the item's place and facing. */
interface StageCompanion {
  id: string;
  /** Its `companion.json`, as a library path. */
  manifestRel: string;
}

/** The companion in use, when the daemon named a manifest this build draws; else null. */
function stageCompanion(species: SpeciesInfo | undefined): StageCompanion | null {
  const manifestRel = companionManifestRel(species);
  return species && manifestRel ? { id: species.id, manifestRel } : null;
}

/** The prop folders of the old species packages (port S10, Part A): still in the library until Part B, named by
 *  scenes saved before, and never placed. The companions are the daemon's list, never a prop. */
function retiredPackages(library: readonly LibraryProp[]): string[] {
  return library.filter((p) => p.category === COMPANION_CATEGORY).map((p) => p.id);
}

/** The props a scene may place: the library without the old species packages, and the companion in use as a
 *  companion to place (a slot that accepts a companion takes it). A library prop that has its id is not the companion
 *  and is left out. */
function placeable(library: readonly LibraryProp[], companion: StageCompanion | null): LibraryProp[] {
  const props = library.filter((p) => p.category !== COMPANION_CATEGORY && p.id !== companion?.id);
  return companion ? [{ id: companion.id, name: companion.id, rel: companion.manifestRel, category: COMPANION_CATEGORY, anchors: [], meta: {} }, ...props] : props;
}

/** The scene's props with the companion in use as its companion, and which item the companion is: the one the
 *  daemon says is in use, or (when the daemon cannot say) the companion slot a standalone scene puts first. An old
 *  species package the scene saved (`retired`) is never one of them. The companion is a manifest, never a name in
 *  the app. */
async function speciesProps(props: string[], standalone: boolean, retired: readonly string[]): Promise<{ props: string[]; companion: string | null; chosen: SpeciesInfo | undefined }> {
  const slot = (list: string[]) => (standalone ? list[0] ?? null : null);
  try {
    const { species, chosen } = await getSpecies();
    const list = companionProps(props, { chosen, installed: species }, standalone, retired);
    const inUse = species.find((s) => s.id === chosen);
    return { props: list, companion: inUse && list.includes(inUse.id) ? inUse.id : slot(list), chosen: inUse };
  } catch {
    const list = companionProps(props, null, standalone, retired);
    return { props: list, companion: slot(list), chosen: undefined };
  }
}

export type Scene = {
  world: string;
  atmosphere: string;
  props: string[];
  camera?: { theta: number; phi: number; radius: number; targetX: number; targetY: number; targetZ?: number };
  /** Optional grounding FX the user saved with the scene (off unless set). */
  shadows?: boolean;
  groundGlow?: boolean;
};

/** An OBS stage world (a v2 manifest): there is no room to face into, the viewer is the camera. */
const STAGE_MANIFEST_VERSION = 2;

/** Resolve a saved overlay scene (library ids) → render commands; the id put on stage is returned. */
const STANDALONE_COMPANION_FACING = 0;

/** A page's own stage: the renderer that draws it (`useAvatarStage`'s `apply`), never the daemon. */
type ApplyToStage = (cmd: AvatarCommand) => Promise<void>;

/** One step of the scene. A step that fails (a library read, a command its stage refused) is said once and skipped:
 *  it never keeps the next one, the companion least of all, off the stage. */
async function step<T>(name: string, run: () => Promise<T>, otherwise: T): Promise<T> {
  try {
    return await run();
  } catch (err) {
    console.warn(`[scene] the ${name} step failed; the rest of the scene goes on`, err);
    return otherwise;
  }
}

export async function applyScene(sc: Scene, apply: ApplyToStage, standalone: boolean): Promise<string | null> {
  let worldSlots: SceneSlot[] | undefined;
  let stageWorld = false;
  const onStage = !sc.world ? null : await step('world', async () => {
    const { worlds } = await getAvatarWorlds();
    const w = worlds.find((x) => x.id === sc.world);
    if (!w) return null;
    stageWorld = w.meta?.manifestVersion === STAGE_MANIFEST_VERSION;
    worldSlots = w.meta.propSlots; // slot-aware prop placement (s-prop-system)
    await apply({
      cmd: 'scene',
      world: avatarAssetUrl(w.rel),
      // The user's exact framed camera rides ALONG with the scene meta so the
      // renderer applies it AFTER the world's async GLB load frames itself —
      // otherwise the late world-load would clobber the restored framing.
      scene: sc.camera ? { ...w.meta, userCamera: sc.camera } : w.meta,
      camera: w.meta.camera?.mode ?? 'birdseye',
    });
    return w.id;
  }, null);
  // Only a built-in preset is applied. A saved id that is not one (a library atmosphere from before the V1 cut) is
  // ignored: the world keeps its own lighting.
  const builtin = sc.atmosphere && Object.hasOwn(BUILTIN_ATMOSPHERES, sc.atmosphere) ? BUILTIN_ATMOSPHERES[sc.atmosphere] : undefined;
  if (builtin) await step('atmosphere', () => apply({ cmd: 'atmosphere', preset: builtin, hdriUrl: '' }), undefined);
  const saved = sc.props ?? [];
  await step('props', async () => {
    // The library is read whenever the scene could place something: a saved prop, or a standalone stage's companion.
    const library = saved.length || standalone ? (await getAvatarProps()).props : [];
    const { props: sceneProps, companion, chosen } = await speciesProps(saved, standalone, retiredPackages(library));
    if (!sceneProps.length) return;
    const inUse = stageCompanion(chosen);
    const props = placeable(library, inUse);
    const placements = placeProps(props, sceneProps, worldSlots).map((item) => {
      const meta = props.find((p) => p.id === item.id)?.meta;
      const defaultClip = meta?.defaultClip;
      // A standalone companion faces the camera: with no world (every prop, as before), and on a stage
      // world (the companion only; other props keep the scene's own facing).
      const faceCamera = standalone && (!sc.world || (stageWorld && item.id === companion));
      const facing = typeof meta?.facing === 'number' ? meta.facing : faceCamera ? STANDALONE_COMPANION_FACING : item.facing;
      // Only the companion is loaded from a creature link, and its link is its companion.json.
      const creatureUrl = inUse && item.id === inUse.id ? avatarAssetUrl(inUse.manifestRel) : undefined;
      return { ...item, facing, ...(typeof defaultClip === 'string' ? { defaultClip } : {}), ...(creatureUrl ? { creatureUrl } : {}) };
    });
    await apply({ cmd: 'scene', props: placements });
  }, undefined);
  // Avatar-only (no world): no async GLB to race, so restore the framed camera
  // directly. (The world path embeds it in the scene meta above instead.)
  const camera = sc.camera;
  if (camera && !sc.world) await step('camera', () => apply({ cmd: 'camera', ...camera }), undefined);
  // Grounding FX last — they re-seat on world/prop load, so apply after both.
  if (sc.shadows || sc.groundGlow) {
    await step('fx', () => apply({ cmd: 'fx', shadows: !!sc.shadows, groundGlow: !!sc.groundGlow }), undefined);
  }
  return onStage;
}

/** On the desktop there is no stage world and the presenter frames the camera: the scene keeps
 *  only the companion's props, the light and the grounding FX. */
export function desktopScene(scene: Scene | undefined): Scene | undefined {
  if (!scene) return undefined;
  const { camera: _camera, ...rest } = scene;
  return { ...rest, world: '' };
}
