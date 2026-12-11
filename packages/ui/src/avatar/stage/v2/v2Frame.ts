/**
 * The stage frame for a v2 companion: the same
 * pure `stageFrame` the v1 stage lays out with (frame.ts), fed from the manifest's own measurements. A v2 body is in
 * metres, placed around the world's origin, so the frame's units are metres and its anchor is (0, 0, 0): the camera
 * looks down -Z at the stage plane z = 0, and the walk region is the frustum minus the body's own size, as for the D3.
 */
import * as THREE from 'three';
import type { ManifestScale } from '@nakama/contracts/companion';
import { resolveStageSize, type StageSizePx } from '../../contracts/stage.ts';
import { stageFrame, type BodyMetrics, type StageFrame } from '../space/frame.ts';
import type { StagePresenter } from '../presenters/presenter.ts';
import type { StageCamera } from '../host/stageView.ts';

/**
 * A v2 companion's standing height on the stage, stage pixels, until its manifest carries one (the STAGE contract's
 * `heightPx`, set once): the D3's (`library/props/d3/creature.json` `behaviour.stage.heightPx`, a third of 720p), so the two
 * companions read the same size on one stage.
 */
const V2_STAGE_HEIGHT_PX = 240;
/** The frame's anchor for a v2 body: the world origin (its frame units are world metres). */
export const V2_FRAME_ORIGIN = { x: 0, y: 0, z: 0 } as const;
/** The depth band, metres, when the presenter names none (the v1 stage's default). */
const DEFAULT_DEPTH_M: [number, number] = [-0.25, 0.25];

/**
 * The body as the frame needs it, from the manifest: standing on y = 0, with a whole body length kept clear around its
 * anchor, at every edge. The skinned body reaches past its standing footprint (the ears, the tail; lying down, the tail
 * on the floor), and the anchor is not its middle.
 */
export function v2Metrics(scale: ManifestScale): BodyMetrics {
  const { height, length, width } = scale;
  const r = Math.max(length, width, Math.hypot(length, width) / 2);
  return { standingHeight: height, feetY: 0, groundRadius: r, standRadius: r, length, air: null };
}

interface V2Layout { frame: StageFrame; camera: StageCamera; notes: string[] }

/** The frame and the camera for this canvas, the companion `heightPx` tall (times the user's size). */
export function v2Layout(presenter: StagePresenter, canvas: StageSizePx, scale: ManifestScale, heightPx = V2_STAGE_HEIGHT_PX, size = 1): V2Layout {
  const { config, notes } = presenter.declare(canvas, Math.round(heightPx * size));
  const body = v2Metrics(scale);
  const frame = stageFrame({
    sizePx: resolveStageSize(config.size), companionHeightPx: config.companionHeightPx, groundLinePx: config.groundLinePx, ceilingPx: config.ceilingPx,
    fovDeg: presenter.fovDeg, depth: floorBand(presenter.depthM ?? DEFAULT_DEPTH_M, config.groundLinePx, config.companionHeightPx / scale.height, presenter.fovDeg, body.groundRadius),
    minAltitude: 0, body,
    // Never flat: a v1 flat stage meets its screen line by its paws (contact.ts), which a v2 body does not have. The
    // floor stays where the scene puts it (the OBS world: the bottom 5% of the canvas, `ground.screenFraction`): the band's
    // near edge comes back instead (floorBand), and the line is raised only when even the far edge cannot keep it.
    flat: false,
  });
  return { frame, camera: { target: new THREE.Vector3(0, frame.cameraY, 0), distance: frame.distance, fovDeg: frame.fovDeg }, notes: [...notes, ...frame.notes] };
}

/**
 * The depth band that keeps the scene's floor line (2026-11-14: "floor should be the bottom 5% of the canvas"):
 * the nearest point of the body (near edge + its radius) stays on screen while ppu (near + r) tan(fov/2) <= the line
 * (frame.ts's raise rule), so the near edge is pulled back to that, never past the far edge.
 */
export function floorBand(depth: [number, number], groundLinePx: number, pxPerUnit: number, fovDeg: number, radius: number): [number, number] {
  const [far, near] = depth;
  const nearMax = groundLinePx / (pxPerUnit * Math.tan((fovDeg * Math.PI) / 360)) - radius - 1e-6;
  return [far, Math.max(far, Math.min(near, nearMax))];
}
