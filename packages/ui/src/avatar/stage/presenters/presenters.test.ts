// One engine, three presenters (STAGE contract): each declares what it shows for the stage size it is given; the
// companion's size is set once and passes through untouched (clamped only to the contract's range, with a note).
import { describe, it, expect } from 'vitest';
import { validateStage } from '../../contracts/stage.ts';
import { obsPresenter } from './obsPresenter.ts';
import { desktopPresenter, stubDesktopFeed } from './desktopPresenter.ts';
import { plainObsStage } from '../worlds.testkit.ts';

const S720 = { widthPx: 1280, heightPx: 720 }, S1080 = { widthPx: 1920, heightPx: 1080 };

describe('the obs presenter (the overlay page OBS loads)', () => {
  it('shows the whole source: ground on the bottom edge, every edge open, the size passed through', () => {
    for (const size of [S720, S1080]) {
      const { config, notes } = obsPresenter().declare(size, 240);
      expect(validateStage(config)).toEqual([]);
      expect(config).toMatchObject({ presenter: 'obs', size, companionHeightPx: 240, groundLinePx: 0, ceilingPx: 0, edges: { left: 'open', right: 'open', top: 'open' } });
      expect(notes).toEqual([]);
    }
  });
  it('clamps a companion taller than half the stage, with a note', () => {
    const { config, notes } = obsPresenter().declare({ widthPx: 640, heightPx: 360 }, 240);
    expect(config.companionHeightPx).toBe(180);
    expect(notes.join()).toMatch(/240 px/);
  });
  it('uses the companion\'s own depth band', () => expect(obsPresenter().depthM).toBeNull());
  it('with an OBS stage world (the plain stage: no geometry, a manifest): its ground line, depth band and field of view', () => {
    const obs = plainObsStage();
    const p = obsPresenter(obs);
    expect(p.world?.ground.style).toBe('none');
    expect(p.depthM).toEqual([-0.3, 0.3]);
    for (const size of [S720, S1080]) {
      const { config } = p.declare(size, 240);
      expect(validateStage(config)).toEqual([]);
      expect(config.groundLinePx).toBe(Math.round(size.heightPx * obs.ground.screenFraction)); // the world's own (0.05 since e956c8d)
    }
    const wrong = structuredClone(obs); wrong.stage = 'desktop';
    expect(() => obsPresenter(wrong)).toThrow(/obs/);
  });
});

describe('the desktop presenter (a stub feed until the app\'s window feed lands)', () => {
  it('stands the companion on the taskbar: the work area\'s bottom is the ground, the screen edges are closed', () => {
    const p = desktopPresenter(stubDesktopFeed({ widthPx: 2560, heightPx: 1440 }, { bottom: 48 }));
    const { config } = p.declare({ widthPx: 2560, heightPx: 1440 }, 240);
    expect(validateStage(config)).toEqual([]);
    expect(config).toMatchObject({ presenter: 'desktop', groundLinePx: 48, ceilingPx: 0, edges: { left: 'closed', right: 'closed', top: 'closed' } });
  });
  it('a taskbar on top becomes the ceiling; a canvas at another scale scales the work area with it', () => {
    const p = desktopPresenter(stubDesktopFeed({ widthPx: 2560, heightPx: 1440 }, { top: 60 }));
    const { config } = p.declare({ widthPx: 1280, heightPx: 720 }, 120);
    expect(config).toMatchObject({ groundLinePx: 0, ceilingPx: 30 });
  });
  it('has no windows yet (the ledges come later)', () => {
    expect(stubDesktopFeed(S1080, { bottom: 40 }).windows()).toEqual([]);
  });
});
