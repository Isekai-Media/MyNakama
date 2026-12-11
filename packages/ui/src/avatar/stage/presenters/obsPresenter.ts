/**
 * The OBS presenter: the overlay page OBS loads. It shows the whole source; every edge is open (the ball gag). With an
 * OBS stage world (`library/worlds/obs_stage_facecam` or `obs_stage_stone`, manifestVersion 2, stage `obs`) it takes that world's ground line, depth
 * band and field of view; the streamer's ground pick is which of those worlds is loaded. The OBS world has no geometry
 * (style `none`): the manifest still applies.
 */
import { validateWorldForEngine, type WorldManifest } from '../../contracts/world.ts';
import { clampHeight, DEFAULT_FOV_DEG, type StagePresenter } from './presenter.ts';

export function obsPresenter(manifest?: unknown): StagePresenter {
  let world: WorldManifest | null = null;
  if (manifest !== undefined) {
    const errors = validateWorldForEngine(manifest);
    if (errors.length) throw new Error(`the OBS stage's manifest is refused: ${errors.join('; ')}`);
    world = manifest as WorldManifest;
    if (world.stage !== 'obs') throw new Error(`the manifest is for the '${world.stage}' stage, not obs`);
  }
  return {
    kind: 'obs', depthM: world ? [world.depthBand.far, world.depthBand.near] : null, fovDeg: world?.camera.fovDeg ?? DEFAULT_FOV_DEG, world,
    declare(canvas, companionHeightPx) {
      const notes: string[] = [];
      const h = clampHeight(companionHeightPx, canvas, notes);
      const groundLinePx = world ? Math.round(world.ground.screenFraction * canvas.heightPx) : 0;
      return {
        config: { presenter: 'obs', size: { ...canvas }, companionHeightPx: h, groundLinePx, ceilingPx: 0, edges: { left: 'open', right: 'open', top: 'open' } },
        notes,
      };
    },
  };
}
