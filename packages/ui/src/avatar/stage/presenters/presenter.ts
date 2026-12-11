/**
 * A presenter shows the one engine somewhere and says what that somewhere is (docs/engine/contracts/STAGE.md):
 * the stage size it is given, what it takes away (a ground line, a ceiling), which edges the companion may leave by,
 * and, for a world, its depth band and field of view. Presenters never move the companion; the stage view does.
 */
import { STAGE_PIN, type PresenterKind, type StageConfig, type StageSizePx } from '../../contracts/stage.ts';
import type { WorldManifest } from '../../contracts/world.ts';
import type { DesktopFeed } from './desktopPresenter.ts';

interface Declaration { config: StageConfig; notes: string[] }

export interface StagePresenter {
  readonly kind: PresenterKind;
  /** The depth band around the anchor in metres, [far, near]; null = the companion's own walk band. */
  readonly depthM: [number, number] | null;
  /** Vertical field of view, degrees. */
  readonly fovDeg: number;
  /** The world it shows (an OBS stage world's manifest); null for a bare overlay or the desktop. */
  readonly world: WorldManifest | null;
  /** The desktop feed (screen, work area, windows): the desktop presenter only. */
  readonly feed?: DesktopFeed;
  /** What it shows for a canvas of this size, with the companion's size set once (clamped only to the contract). */
  declare(canvas: StageSizePx, companionHeightPx: number): Declaration;
}

/** The companion's size, kept unless the contract's range refuses it (24 px up to half the stage height). */
export function clampHeight(heightPx: number, canvas: StageSizePx, notes: string[]): number {
  const { min, maxFractionOfHeight } = STAGE_PIN.companionHeightPx;
  const max = Math.floor(canvas.heightPx * maxFractionOfHeight);
  const h = Math.max(min, Math.min(max, Math.round(heightPx)));
  if (h !== heightPx) notes.push(`the companion's ${heightPx} px is outside the stage's range (${min} to ${max} px at ${canvas.widthPx}x${canvas.heightPx}): ${h} px`);
  return h;
}

export const DEFAULT_FOV_DEG: number = STAGE_PIN.defaultFovDeg;
