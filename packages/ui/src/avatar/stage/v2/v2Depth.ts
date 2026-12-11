/**
 * Depth on the stage (finding 5, the stage follow-up): a v2 body drawn `k` times its size (the engine's depth layer,
 * companion/v2/depth.ts) is one body moving toward or away from the lens, so everything the stage draws around it
 * follows that drawn scale: its contact shadow, its presence in the frame, its speech bubble. The engine owns the
 * scale; the stage only reads it (`setDepth(NaN)` asks nothing and answers the scale drawn now).
 */
import type { ManifestScale } from '@nakama/contracts/companion';
import type { CompanionEngine } from '../../companion/v2/engine.ts';
import type { StageFrame } from '../space/frame.ts';
import type { ShadowSpot } from '../space/shadow.ts';

/** The contact shadow is this much of the drawn footprint's length wide (the v1 stage's SHADOW_WIDTH). */
export const V2_SHADOW_WIDTH = 0.8;
/** The look without a world's `contactShadow` (the v1 stage's default). */
export const V2_SHADOW_LOOK = { opacity: 0.3, softness: 0.6 } as const;

/** The tolerances the depth pins hold the stage to (v2Depth.test.ts), named once. */
export const DEPTH_STAGE_TOLERANCE = {
  /** The shadow's width against the drawn body's, as a fraction. */
  shadowScale: 0.01,
  /** The bubble against the drawn crown and the drawn height, stage pixels. */
  bubblePx: 1,
  /** The nearest foot point against the bottom of the canvas, stage pixels. */
  footPx: 0.5,
  /** The drawn scale counts as arrived at its target within this. */
  arrived: 1e-3,
} as const;

/** The scale the body is drawn at now (1: no depth layer, or the default). */
export function drawnScale(e: Pick<CompanionEngine, 'setDepth'> | null | undefined): number {
  if (!e || typeof e.setDepth !== 'function') return 1;
  const now = e.setDepth(Number.NaN).now;
  return Number.isFinite(now) && now > 0 ? now : 1;
}

/**
 * The biggest drawn scale whose feet the floor band still holds on the floor line (the ruling, 2026-11-19): the
 * grown body's region keeps its nearest foot point at the band's near edge + r (the floor line, floorBand) while its near
 * edge comes in by (k - 1) r; it reaches the far edge at k = 1 + (near - far) / r. Past it the body is in close-up: the
 * frame's bottom crops its feet, as a camera would. The engine's near end (companion/v2/depth.ts) is not capped by it.
 */
export function floorHoldsScale(band: readonly [number, number], radius: number): number {
  const [far, near] = band;
  return radius > 0 ? 1 + Math.max(0, near - far) / radius : Number.POSITIVE_INFINITY;
}

/** A body drawn `k` times its size is in close-up: the floor band cannot hold its feet on the floor line. */
export function isCloseUp(k: number, band: readonly [number, number], radius: number): boolean {
  return k > floorHoldsScale(band, radius) + DEPTH_STAGE_TOLERANCE.arrived;
}

/**
 * The contact shadow of a v2 body at (x, z), standing at height `y`, drawn `k` times its size: as wide as the drawn
 * footprint, lying on its surface, or facing the screen on a surface at or above the camera's eye (seen from below).
 */
export function v2ShadowSpot(f: StageFrame, scale: ManifestScale, at: { x: number; y: number; z: number }, k: number, look: { opacity: number; softness: number } = V2_SHADOW_LOOK): ShadowSpot {
  return { x: at.x, y: at.y, z: at.z, width: scale.length * V2_SHADOW_WIDTH * k, billboard: at.y >= f.cameraY, opacity: look.opacity, softness: look.softness };
}
