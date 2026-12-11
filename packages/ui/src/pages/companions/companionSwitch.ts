/**
 * A switch of companion in the Companion Studio (port S8; ruling: "switching swaps the GLB behind a
 * loading screen"). Pure. Every companion the studio shows gets its own STAGED LOAD: the overlay comes back, the
 * preview loads again, and the studio unlocks when that load's stages are done, never on what an earlier load
 * reported. A load that fails offers the other companions from the overlay (`wayOut`), and one click back to the last companion
 * that loaded (`wayBackTo`). The hooks that hold this state
 * are useStudioLock.ts.
 */
import { currentCompanionId } from '@nakama/contracts/companionIds';
import type { CompanionLoadRecord, SpeciesDetail, SpeciesInfo } from '../../api/species.ts';
import type { PipelineInput, StageView } from './loadPipeline.ts';
import type { PreviewBridge } from './usePreviewBridge.ts';

export interface StagedLoad {
  /** The companion this load is for (null: none is installed); undefined before the first load is staged. */
  companion: string | null | undefined;
  /** Counts every staged load: the first open, then one per switch. */
  load: number;
  /** Counts the loads that load the preview again (a switch away from another companion). */
  reloads: number;
}

export const NOT_STAGED: StagedLoad = { companion: undefined, load: 0, reloads: 0 };

/**
 * The staged load for the companion in use: the same object while nothing changes, a new load when the companion does.
 * The preview is loaded again only when another companion was on it; the first open is already loading it. A switch made
 * while the studio is hidden behind another section (Settings › Companion writes the same store) waits until the studio
 * is shown, so the stages load where they can draw.
 */
export function stageSwitch(staged: StagedLoad, chosen: string | null, hidden: boolean): StagedLoad {
  if (hidden || staged.companion === chosen) return staged;
  const switched = staged.companion !== undefined && staged.companion !== null;
  return { companion: chosen, load: staged.load + 1, reloads: staged.reloads + (switched ? 1 : 0) };
}

const stagedFor = (staged: StagedLoad, chosen: string | null): boolean => staged.companion !== undefined && staged.companion === chosen;

/** The pipeline's "done" unlocks the studio only when it is the done of the load staged for the companion in use. */
export const mayUnlock = (done: boolean, staged: StagedLoad, chosen: string | null): boolean => done && stagedFor(staged, chosen);

/** The lock and the overlay, from the load the studio last unlocked for and the load whose overlay last finished its fade. */
export function lockView(staged: StagedLoad, chosen: string | null, unlockedLoad: number | null, fadedLoad: number | null): { unlocked: boolean; overlayGone: boolean } {
  const unlocked = stagedFor(staged, chosen) && unlockedLoad === staged.load;
  return { unlocked, overlayGone: unlocked && fadedLoad === staged.load };
}

/** The app stage waits for the detail of the companion in use: the one read before a switch is not it. */
export const detailIsFor = (detail: Pick<SpeciesDetail, 'id'> | null, chosen: string | null): boolean => chosen === null || detail?.id === chosen;

const NO_PREVIEW: PipelineInput['preview'] = { ready: false, canLoad: false, loads: {} };

/** What the preview has reported for the load under way (`attempt`); reports left from the page before a reload are not it. */
export function freshPreview(bridge: Pick<PreviewBridge, 'attempt' | 'ready' | 'can' | 'loads'>, attempt: number): PipelineInput['preview'] {
  return bridge.attempt === attempt ? { ready: bridge.ready, canLoad: bridge.can.load, loads: bridge.loads } : NO_PREVIEW;
}

/**
 * Whether the loading overlay offers the other installed companions (port S8, Part B). A load that fails keeps the
 * studio inert, and the studio's own picker is under it: without a way out, a companion whose body will not load could
 * never be changed back from the studio. Offered only while the studio is locked on a failure and there is another
 * companion to choose; choosing one is a new staged load.
 */
export function wayOut(state: { failed: Pick<StageView, 'id'> | null; unlocked: boolean; installed: number }): boolean {
  return state.failed !== null && !state.unlocked && state.installed > 1;
}

/** Where the overlay's way back goes, as the overlay shows it. `lastGood`: it is the last companion that loaded. */
export interface WayBackTarget {
  id: string;
  name: string;
  lastGood: boolean;
}

/**
 * Where the way back from the companion in use goes: where the daemon says (the last
 * companion that loaded, else the dragon; `GET /api/species/load`), never the companion in use; with no word from the
 * daemon, another installed companion. Null when nothing else is installed.
 */
export function wayBackTo(record: Pick<CompanionLoadRecord, 'lastGood' | 'wayBack'> | null, species: readonly Pick<SpeciesInfo, 'id' | 'name'>[], chosen: string | null): WayBackTarget | null {
  const other = (id: string | null | undefined) => (id ? species.find((s) => s.id === id && s.id !== chosen) : undefined);
  const target = other(record?.wayBack) ?? species.find((s) => s.id !== chosen);
  if (!target) return null;
  return { id: target.id, name: target.name, lastGood: !!record?.lastGood && currentCompanionId(record.lastGood) === target.id };
}

/**
 * Whether the overlay offers the way back: while the studio is locked on a load that failed now, failed on an earlier
 * try of this companion (a Retry is under way: once, the way out hid for the whole Retry), or failed on the last run.
 */
export function wayBackShown(state: { unlocked: boolean; failed: boolean; triedBefore: boolean; failedLastRun: boolean }): boolean {
  return !state.unlocked && (state.failed || state.triedBefore || state.failedLastRun);
}

/** The stages that are the companion's own body: a failure of these is the companion's. */
const COMPANION_STAGES: ReadonlySet<StageView['id']> = new Set(['model', 'animations']);

/**
 * What the studio tells the daemon of a load (`POST /api/species/load`): good once the previewed load is unlocked and
 * every stage, the model included, is done; failed when the model or its clips fail. With no preview (a desk, or a
 * set-up streamer off air: stagePreview.ts) the studio loads no model, and the app's read or the world failing is not
 * the companion's body: no word then. Going live with the studio open keeps it unlocked, so `done` waits for the model.
 */
export function loadVerdict(state: { previewing: boolean; unlocked: boolean; done: boolean; failed: Pick<StageView, 'id'> | null }): 'ok' | 'failed' | null {
  if (!state.previewing) return null;
  if (state.unlocked && state.done) return 'ok';
  return state.failed && COMPANION_STAGES.has(state.failed.id) ? 'failed' : null;
}
