import { expect, it } from 'vitest';
import { desktopScene } from './overlayScene.ts';

it('on the desktop the companion keeps its props and light, without a stage world or a framed camera', () => {
  const scene = { world: 'obs_stage', atmosphere: 'dusk', props: ['d3'], shadows: true, camera: { theta: 1, phi: 1, radius: 3, targetX: 0, targetY: 1 } };
  expect(desktopScene(scene)).toEqual({ world: '', atmosphere: 'dusk', props: ['d3'], shadows: true });
  expect(desktopScene(undefined)).toBeUndefined();
});
