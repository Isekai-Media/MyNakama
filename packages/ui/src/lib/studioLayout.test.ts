/** The Companion Studio's layout rules: the preview/tabs split (dragged, clamped, remembered), when the tabs stack
 *  under the preview, and the pop-out window's size at the stage's aspect. */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TABS_PX,
  MIN_TABS_PX,
  STACK_BELOW_PX,
  TABS_WIDTH_KEY,
  clampTabsWidth,
  dragTabsWidth,
  loadTabsWidth,
  popOutSize,
  saveTabsWidth,
  stacked,
} from './studioLayout.ts';

const memory = (seed: Record<string, string> = {}) => {
  const data = { ...seed };
  return { getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => { data[k] = v; }, data };
};

describe('the split', () => {
  it('dragging the handle left widens the tabs, right narrows them', () => {
    expect(dragTabsWidth(360, 1000, 900)).toBe(460);
    expect(dragTabsWidth(360, 1000, 1050)).toBe(310);
  });

  it('the tabs keep a usable width and never take more than 60% of the page', () => {
    expect(clampTabsWidth(100, 1600)).toBe(MIN_TABS_PX);
    expect(clampTabsWidth(1400, 1600)).toBe(960);
    expect(clampTabsWidth(420, 1600)).toBe(420);
  });

  it('an unmeasured page keeps the asked width within the minimum', () => {
    expect(clampTabsWidth(420, 0)).toBe(420);
  });
});

describe('the remembered width', () => {
  it('is saved and read back per viewer', () => {
    const store = memory();
    saveTabsWidth(store, 455.6);
    expect(store.data[TABS_WIDTH_KEY]).toBe('456');
    expect(loadTabsWidth(store)).toBe(456);
  });

  it('a missing, broken or throwing store gives the default', () => {
    expect(loadTabsWidth(memory())).toBe(DEFAULT_TABS_PX);
    expect(loadTabsWidth(memory({ [TABS_WIDTH_KEY]: 'wide' }))).toBe(DEFAULT_TABS_PX);
    expect(loadTabsWidth(memory({ [TABS_WIDTH_KEY]: '-5' }))).toBe(DEFAULT_TABS_PX);
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    expect(loadTabsWidth(broken)).toBe(DEFAULT_TABS_PX);
    expect(() => saveTabsWidth(broken, 400)).not.toThrow();
    expect(loadTabsWidth(null)).toBe(DEFAULT_TABS_PX);
  });
});

describe('stacking', () => {
  it('below about 1100 px the tabs drop under the preview', () => {
    expect(STACK_BELOW_PX).toBe(1100);
    expect(stacked(1099)).toBe(true);
    expect(stacked(1100)).toBe(false);
    expect(stacked(0)).toBe(false);
  });
});

describe('the pop-out window', () => {
  it('opens at the stage aspect, fitted inside a comfortable box', () => {
    expect(popOutSize({ width: 1920, height: 1080 })).toEqual({ width: 960, height: 540 });
    expect(popOutSize({ width: 1080, height: 1920 })).toEqual({ width: 405, height: 720 });
    expect(popOutSize({ width: 1280, height: 720 })).toEqual({ width: 960, height: 540 });
  });
});
