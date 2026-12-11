import { expect, it } from 'vitest';
import { SceneBehaviour } from './sceneBehaviour.ts';

it('defaults are inert; overrides restore the newest energy, range and gaze', () => {
  const b = new SceneBehaviour();
  b.preferences('hyper', 'air'); b.look('cursor');
  expect(b.resolve()).toEqual({ energy: 'hyper', range: 'air', gaze: 'cursor' });
  b.scene('idle-away'); expect(b.resolve()).toEqual({ energy: 'idle', range: 'ground', gaze: null });
  b.preferences('lively', 'everywhere'); b.look([20, 30]);
  expect(b.resolve().energy).toBe('idle');
  b.scene('default'); expect(b.resolve()).toEqual({ energy: 'lively', range: 'everywhere', gaze: [20, 30] });
});
it('watching and conversational use existing cadence and gaze, never a speech command', () => {
  const b = new SceneBehaviour();
  b.scene('watching-game'); expect(b.resolve()).toEqual({ energy: 'calm', range: 'ground', gaze: null });
  b.scene('conversational'); expect(b.resolve()).toEqual({ energy: 'calm', range: 'ground', gaze: 'camera' });
  b.scene('default'); expect(b.resolve()).toEqual({ energy: 'calm', range: 'everywhere', gaze: null });
});
