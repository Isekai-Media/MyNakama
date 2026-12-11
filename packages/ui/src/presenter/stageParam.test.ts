import { expect, it } from 'vitest';
import { withDesktopStage } from './stageParam.ts';

it('adds ?stage=desktop when it is missing (the engine picks its desktop presenter from it)', () => {
  expect(withDesktopStage('')).toBe('?stage=desktop');
  expect(withDesktopStage('?debug=1')).toBe('?debug=1&stage=desktop');
});

it('leaves a URL that already names the desktop stage alone', () => {
  expect(withDesktopStage('?stage=desktop')).toBeNull();
  expect(withDesktopStage('?x=1&stage=desktop')).toBeNull();
});

it('corrects another stage to the desktop one', () => {
  expect(withDesktopStage('?stage=obs')).toBe('?stage=desktop');
});
