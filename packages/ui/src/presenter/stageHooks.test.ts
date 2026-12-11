import { expect, it, vi } from 'vitest';
import { stageHooksOf } from './stageHooks.ts';

it('no engine hooks yet: none (the window stays click-through and the shell hides it to rest)', () => {
  expect(stageHooksOf({ status: 'Ready', fire: vi.fn() })).toBeNull();
  expect(stageHooksOf(null)).toBeNull();
});

it('lights up as soon as the engine\'s stage returns a hit test and a dormant switch', () => {
  const hitTest = vi.fn(() => true);
  const setDormant = vi.fn();
  const hooks = stageHooksOf({ status: 'Ready', hitTest, setDormant });
  expect(hooks?.hitTest(1, 2)).toBe(true);
  hooks?.setDormant(true);
  expect(setDormant).toHaveBeenCalledWith(true);
});

it('a hit test alone is enough; dormant is then a no-op', () => {
  const hooks = stageHooksOf({ hitTest: () => false });
  expect(hooks).not.toBeNull();
  expect(() => hooks!.setDormant(true)).not.toThrow();
});
