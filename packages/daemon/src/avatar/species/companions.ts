/**
 * The companions in the library (port S8, Part A): every entry of `companions/index.json` whose folder holds a
 * readable `companion.json` (`manifest: 2`) and its model file. Since port S10, Part A, they are the WHOLE species
 * list: the old species packages (a prop folder with a creature card, the old D3) are not read for the list, the
 * choice or the self brief. Each entry carries `manifest: 2`, the body engine that draws it.
 *
 * Every file is read through the library's checked readers (`packageFiles.ts`): a path is built only from an index
 * entry that names a family folder and a companion folder, and the model path only from a plain name inside that
 * folder. Anything unreadable or unexpected leaves that companion out; nothing here throws.
 */
import { COMPANION_MANIFEST_VERSION } from '@nakama/contracts/companion';
import { currentCompanionId } from '@nakama/contracts/companionIds';
import type { MissingModel, MovementKind, SpeciesDetail, SpeciesInfo, SpeciesMovement } from '@nakama/contracts/species';
import { COMPANIONS_DIR, isCompanionRel } from '../library.js';
import { logger } from '../../core/logger.js';
import { familyLine } from './familyLines.js';
import type { PackageFiles } from './packageFiles.js';

export const COMPANION_INDEX = `${COMPANIONS_DIR}/index.json`;
const MANIFEST_FILE = 'companion.json';
/** The index is short; one longer than this is read only this far. */
export const MAX_COMPANIONS = 64;
/** The importer refuses a longer name (`scripts/companion/import-companion.mjs`); a hand-made manifest is cut here. */
const NAME_MAX = 80;
/** A family or companion folder name, as the authoring pipeline writes them; a companion's id is its folder's name. */
const FOLDER = /^[a-z0-9][a-z0-9_-]*$/i;
/** The clip kind that is a road between two loops, whatever its name (`wake`). */
const TRANSITION = 'transition';
/** A clip named `x_to_y` is a change from one posture to another. */
const CHANGE = /_to_/;
/** What the creature is, in a word or two: a manifest's `kind` is cut at this length. */
export const SPECIES_KIND_MAX = 40;

/** The manifest's own word for what the creature is; none when it names none. Never its name, id or family. */
export function kindOf(raw: unknown): string | undefined {
  return (typeof raw === 'string' && raw.trim().slice(0, SPECIES_KIND_MAX).trim()) || undefined;
}

/** A clip by its name and loop: a loop it stays in, a one-shot it plays, or a change (`x_to_y`). */
export function movementKind(clip: { name: string; loop?: boolean }): MovementKind {
  if (CHANGE.test(clip.name)) return 'change';
  return clip.loop ? 'stay' : 'move';
}

/** A companion as the species list carries it: the list's fields, the mark, and where its manifest is. It sits in
 *  no prop folder, so `propId` is '' (no prop has that id), and it ships no thumb and, until birth moves to the
 *  manifest, no egg: `birth` is null and the first run shows the placeholder egg. */
type CompanionSpecies = SpeciesInfo & Required<Pick<SpeciesInfo, 'manifest' | 'manifestRel'>>;

export interface InstalledCompanion {
  info: CompanionSpecies;
  /** Its folder, as a library path (`companions/<family>/<id>`). */
  dir: string;
  /** Its model file, as a library path, and that file's size on disk. */
  modelRel: string;
  modelBytes: number;
  /** Its `companion.json`, as read. */
  manifest: Record<string, unknown>;
}

interface CompanionListing {
  installed: InstalledCompanion[];
  /** Companions whose manifest reads but whose model file is not there, named as the packages missing theirs are. */
  missing: MissingModel[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const byName = (a: SpeciesInfo, b: SpeciesInfo): number => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

/** An index entry's folder: `<family>/<id>`, two plain folder names. */
function folderOf(entry: unknown): { family: string; id: string } | null {
  if (!isObj(entry) || typeof entry.path !== 'string') return null;
  const parts = entry.path.split('/');
  if (parts.length !== 2 || !parts.every((p) => FOLDER.test(p))) return null;
  return { family: parts[0]!, id: parts[1]! };
}

export async function listCompanions(files: Pick<PackageFiles, 'json' | 'size'>): Promise<CompanionListing> {
  const index = await files.json(COMPANION_INDEX);
  const entries = isObj(index) && Array.isArray(index.companions) ? index.companions.slice(0, MAX_COMPANIONS) : [];
  const installed: InstalledCompanion[] = [];
  const missing: MissingModel[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const folder = folderOf(entry);
    if (!folder) continue;
    const dir = `${COMPANIONS_DIR}/${folder.family}/${folder.id}`;
    const manifest = await files.json(`${dir}/${MANIFEST_FILE}`);
    if (!isObj(manifest) || manifest.manifest !== COMPANION_MANIFEST_VERSION || manifest.id !== folder.id || seen.has(folder.id)) continue;
    const modelFile = isObj(manifest.model) ? text(manifest.model.file) : null;
    const modelRel = modelFile ? `${dir}/${modelFile}` : null;
    if (!modelRel || !isCompanionRel(modelRel)) continue;
    seen.add(folder.id);
    const name = text(manifest.name)?.trim().slice(0, NAME_MAX).trim() || folder.id;
    const modelBytes = await files.size(modelRel);
    if (modelBytes === null) {
      missing.push({ propId: `${folder.family}/${folder.id}`, name });
      continue;
    }
    const family = text(manifest.family) ?? folder.family;
    const kind = kindOf(manifest.kind);
    installed.push({
      info: {
        id: folder.id,
        propId: '',
        name,
        family,
        ...(kind ? { kind } : {}),
        birth: null,
        thumbRel: null,
        description: familyLine(family),
        manifest: COMPANION_MANIFEST_VERSION,
        manifestRel: `${dir}/${MANIFEST_FILE}`,
      },
      dir,
      modelRel,
      modelBytes,
      manifest,
    });
  }
  installed.sort((a, b) => byName(a.info, b.info));
  return { installed, missing };
}

/** The companion while nothing is chosen, by id: the first of these that is installed. The fox alone since swap
 *  part 1. With the two lists below, the only places a fallback names a companion. */
export const DEFAULT_COMPANION_IDS: readonly string[] = ['fox'];

/** A saved choice that is no longer installed (V1, 2026-12-07: a companion taken out of the library): the first
 *  installed of these, before `DEFAULT_COMPANION_IDS`. The dragon, the other companion V1 ships, so a saved persona
 *  whose companion left still opens with a body. */
export const MISSING_CHOICE_IDS: readonly string[] = ['dragon'];

/** Saved ids that keep the nothing-chosen path: the old package's `d3` has opened as the default since swap part 1,
 *  word for word a first run (`kindInBrief.test.ts`), and an existing install opens as it did. */
export const DEFAULT_CHOICE_IDS: readonly string[] = ['d3'];

/** Each missing id is logged once per run, not on every list call. */
const loggedMissing = new Set<string>();

/**
 * The companion in use, out of the installed ones (`species`, the list as the route gives it): the chosen one while
 * it is installed. A saved id from before the companion home (`dragon`, `fox`) is read as its current
 * id (`@nakama/contracts/companionIds`); the saved setting itself is not rewritten. A choice no longer installed (a companion taken out of the library) falls back to the first
 * installed of `MISSING_CHOICE_IDS` (the dragon), with one log line naming the saved id; the saved word itself is
 * kept, so the same id installed again is the choice again. With nothing chosen, a saved `DEFAULT_CHOICE_IDS` id,
 * or none of those installed, it is the first installed of `DEFAULT_COMPANION_IDS`, and with none of those the first listed.
 * It is null only when nothing is installed, and it never throws. The list's route and the self brief
 * (`portrait.ts`) both resolve through here, so they never name two different bodies.
 */
export function resolveChosen<S extends SpeciesInfo>(chosen: string | null | undefined, species: readonly S[]): S | null {
  const installed = (id: string | null | undefined): S | undefined => species.find((s) => s.id === id);
  const first = (ids: readonly string[]): S | undefined => ids.map(installed).find((s) => s !== undefined);
  const own = installed(currentCompanionId(chosen));
  if (own) return own;
  const missing = !!chosen && !DEFAULT_CHOICE_IDS.includes(chosen);
  const stand = (missing ? first(MISSING_CHOICE_IDS) : undefined) ?? first(DEFAULT_COMPANION_IDS) ?? species[0] ?? null;
  if (missing && stand && !loggedMissing.has(chosen)) {
    loggedMissing.add(chosen);
    logger.info({ saved: chosen, using: stand.id }, 'the saved companion is not installed; using another');
  }
  return stand;
}

/** The manifest's clips as the studio groups them: a transition is a change, a loop is stayed in, the rest are played once. */
function movements(clips: unknown): SpeciesMovement[] {
  if (!Array.isArray(clips)) return [];
  const out: SpeciesMovement[] = [];
  for (const c of clips) {
    if (!isObj(c) || typeof c.name !== 'string' || !c.name) continue;
    const loop = c.loop === true;
    out.push({ name: c.name, kind: c.kind === TRANSITION ? 'change' : movementKind({ name: c.name, loop }), loop });
  }
  return out;
}

/** One manifest v2 companion's page in the Companion Studio, from its manifest alone. Its height on the stage is the
 *  body engine's to say, and a manifest offers no voices or effects. */
export function companionDetail(c: InstalledCompanion): SpeciesDetail & CompanionSpecies {
  const scale = isObj(c.manifest.scale) ? c.manifest.scale : null;
  return {
    ...c.info,
    model: {
      file: c.modelRel.split('/').pop() ?? c.modelRel,
      bytes: c.modelBytes,
      rig: c.info.family,
      bodyLengthM: num(scale?.length),
      heightPx: null,
    },
    movements: movements(c.manifest.clips),
    defaultClip: text(c.manifest.base),
    voices: [],
    effects: [],
  };
}

/** The self brief keeps a `look:` line of at most `LOOK_MAX_CHARS` (`avatar/body.ts`) and leaves a longer one out
 *  whole; a companion's line is worded to fit under it (pinned in `kindInBrief.test.ts`). */
export const COMPANION_LOOK_MAX_CHARS = 360;
/** A clip name the look line words: a plain name, as the authoring pipeline writes them. Any other is left out, uncounted. */
const CLIP_NAME = /^[a-z0-9][a-z0-9_]{0,39}$/i;
const SIZE_UNIT = 'metre';
const SIZE_DECIMALS = 2;

/** A length in metres, as a short number; null when it is not a real, positive one. */
function metres(v: unknown): string | null {
  const n = num(v);
  return n !== null && n > 0 ? String(Number(n.toFixed(SIZE_DECIMALS))) : null;
}

/** ` <label>: a, b, c.`, or with `and N more` when not every name fits in `room` characters; '' when none does. */
function named(label: string, names: readonly string[], room: number): string {
  const whole = ` ${label}: ${names.join(', ')}.`;
  if (names.length === 0 || whole.length <= room) return names.length ? whole : '';
  for (let kept = names.length - 1; kept > 0; kept--) {
    const cut = ` ${label}: ${names.slice(0, kept).join(', ')} and ${names.length - kept} more.`;
    if (cut.length <= room) return cut;
  }
  return '';
}

/**
 * What a manifest v2 companion is, in one short line for the self brief's `look:` (port S8, Part B): its name and
 * kind, its size from `scale`, the loops it stays in and the moves it plays (the changes between loops are roads,
 * not said). From its manifest alone: a v2 companion ships no portrait.txt. Never longer than
 * `COMPANION_LOOK_MAX_CHARS`: a long clip list is cut and counted.
 */
export function companionLook(c: InstalledCompanion): string {
  const head = `Body: ${c.info.name}${c.info.kind ? `, a ${c.info.kind}` : ''}.`;
  const scale = isObj(c.manifest.scale) && (c.manifest.scale.unit === undefined || c.manifest.scale.unit === SIZE_UNIT) ? c.manifest.scale : null;
  const tall = metres(scale?.height), long = metres(scale?.length);
  const sizes = [tall ? `${tall} m tall` : '', long ? `${long} m long` : ''].filter(Boolean);
  const clips = movements(c.manifest.clips).filter((m) => CLIP_NAME.test(m.name));
  const moves = clips.filter((m) => m.kind === 'move').map((m) => m.name);
  let line = head + (sizes.length ? ` Size: ${sizes.join(', ')}.` : '');
  line += named('Stays in', clips.filter((m) => m.kind === 'stay').map((m) => m.name), COMPANION_LOOK_MAX_CHARS - line.length);
  line += named(`Moves (${moves.length})`, moves, COMPANION_LOOK_MAX_CHARS - line.length);
  return line.slice(0, COMPANION_LOOK_MAX_CHARS);
}
