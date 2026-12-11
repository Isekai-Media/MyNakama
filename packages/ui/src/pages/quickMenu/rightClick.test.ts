import { describe, expect, it, vi } from 'vitest';
import { rightClickOnCompanion, type RightClickDeps } from './rightClick.ts';

function rig(over: Partial<RightClickDeps> = {}) {
  const deps: RightClickDeps = {
    shown: () => true,
    hitTest: vi.fn(() => true),
    poke: vi.fn(),
    open: vi.fn(),
    ...over,
  };
  const preventDefault = vi.fn();
  const event = { clientX: 40, clientY: 50, preventDefault };
  return { deps, event, preventDefault };
}

describe('right click on the companion', () => {
  it('on the body, plays the poke at once and opens the menu there', () => {
    const { deps, event, preventDefault } = rig();
    rightClickOnCompanion(event, deps);
    expect(deps.hitTest).toHaveBeenCalledWith(40, 50);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(deps.poke).toHaveBeenCalledTimes(1);
    expect(deps.open).toHaveBeenCalledWith(40, 50);
  });

  it('off the body does nothing', () => {
    const { deps, event, preventDefault } = rig({ hitTest: vi.fn(() => false) });
    rightClickOnCompanion(event, deps);
    expect(preventDefault).not.toHaveBeenCalled();
    expect(deps.poke).not.toHaveBeenCalled();
    expect(deps.open).not.toHaveBeenCalled();
  });

  it('during the walk-in does nothing, and the body is not asked', () => {
    const { deps, event, preventDefault } = rig({ shown: () => false });
    rightClickOnCompanion(event, deps);
    expect(deps.hitTest).not.toHaveBeenCalled();
    expect(preventDefault).not.toHaveBeenCalled();
    expect(deps.poke).not.toHaveBeenCalled();
    expect(deps.open).not.toHaveBeenCalled();
  });
});
