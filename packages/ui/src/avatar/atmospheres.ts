import type { AtmospherePreset } from '../api/avatar.ts';

/**
 * Built-in lighting/atmosphere presets (engine-side, no assets needed). These
 * ship in code so mood is available out of the box (the library ships no
 * atmospheres). All keep a transparent sky so they stay
 * OBS-overlay-safe; `night` uses a faint colour wash only in the Studio.
 *
 * Intensities target three.js physically-correct lighting (r155+).
 */
export const BUILTIN_ATMOSPHERES: Record<string, AtmospherePreset> = {
  studio: {
    name: 'Studio',
    sky: 'transparent',
    rimLight: true,
    lights: [
      { type: 'hemi', sky: '#ffffff', ground: '#3a3a44', intensity: 0.55 },
      { type: 'dir', color: '#ffffff', intensity: 2.0, dir: [-1, -1.4, -1] },
    ],
  },
  soft: {
    name: 'Soft',
    sky: 'transparent',
    rimLight: false,
    lights: [
      { type: 'hemi', sky: '#fff4ea', ground: '#4a4450', intensity: 0.9 },
      { type: 'dir', color: '#fff0e0', intensity: 1.2, dir: [-0.6, -1.2, -0.8] },
    ],
  },
  sunset: {
    name: 'Sunset',
    sky: 'transparent',
    rimLight: true,
    lights: [
      { type: 'hemi', sky: '#ffd9a0', ground: '#2a1f2e', intensity: 0.5 },
      { type: 'dir', color: '#ffb066', intensity: 2.4, dir: [-1.2, -0.7, -0.6] },
      { type: 'dir', color: '#5577ff', intensity: 0.5, dir: [1, -0.4, 0.8] },
    ],
  },
  night: {
    name: 'Night',
    sky: 'transparent',
    rimLight: true,
    lights: [
      { type: 'hemi', sky: '#26304a', ground: '#0a0c14', intensity: 0.6 },
      { type: 'dir', color: '#9fb4ff', intensity: 1.1, dir: [-0.8, -1.0, -0.7] },
    ],
  },
  neon: {
    name: 'Neon',
    sky: 'transparent',
    rimLight: true,
    pro: true,
    lights: [
      { type: 'hemi', sky: '#1a1030', ground: '#10202a', intensity: 0.5 },
      { type: 'point', color: '#ff3ea5', intensity: 6, position: [-1.2, 1.4, 0.8] },
      { type: 'point', color: '#36e0ff', intensity: 6, position: [1.2, 1.2, 0.8] },
    ],
  },
  horror: {
    name: 'Horror (uplight)',
    sky: 'transparent',
    rimLight: false,
    pro: true,
    lights: [
      { type: 'hemi', sky: '#202028', ground: '#000000', intensity: 0.18 },
      // the flashlight-under-the-chin: a spot from below the face, pointing up
      { type: 'spot', color: '#d8e0ff', intensity: 14, position: [0, 0.4, 0.6], target: [0, 1.5, 0], angle: 0.7 },
    ],
  },
  // The authoring pipeline's studio light (its scene's `stage.json` studioLight and
  // `scene.js` 159–160): a sky fill of 1.2 and one key of 2.2 from the camera's side, front-left-above (the authoring pipeline's
  // `from` [-1.5, 3, 5]), plus ONE soft rim from behind on the right in place of the Studio's pair: three lights, not four.
  studioLight: {
    name: 'Studio light',
    sky: 'transparent',
    rimLight: false,
    lights: [
      { type: 'hemi', sky: '#ffffff', ground: '#888888', intensity: 1.2 },
      { type: 'dir', color: '#ffffff', intensity: 2.2, dir: [1.5, -3, -5] },
      { type: 'dir', color: '#dfe8ff', intensity: 0.8, dir: [-1.6, -1.3, 1.5] },
    ],
  },
};

export const ATMOSPHERE_ORDER = ['studio', 'soft', 'sunset', 'night', 'neon', 'horror', 'studioLight'] as const;
