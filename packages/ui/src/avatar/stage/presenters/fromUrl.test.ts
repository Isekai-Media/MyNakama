// Which presenter an overlay page uses (its URL), what a v2 manifest swaps it for, and when a world has no geometry.
import { describe, it, expect } from 'vitest';
import { presenterFromUrl, presenterForManifest, hasGeometry, isStageManifest } from './fromUrl.ts';
import { stubDesktopFeed } from './desktopPresenter.ts';
import { libraryWorld as world, plainObsStage } from '../worlds.testkit.ts';

const SCREEN = { width: 2560, height: 1440, availHeight: 1392, availTop: 0 };
/** An avatar world (v1): no `manifestVersion`, the shape of the first VR-avatar-era worlds (none ships in V1). */
const V1_WORLD = { name: 'A v1 room', tier: 'lite', overlayMode: '3d', sky: 'transparent', scale: 1, spawn: { pos: [0, 0, 0.6], facing: 0 }, camera: { mode: 'full', radius: 29, target: [0, 1, 0] } };

describe('presenterFromUrl', () => {
  it('is the OBS presenter by default (the overlay page OBS loads)', () => {
    expect(presenterFromUrl('', SCREEN).kind).toBe('obs');
    expect(presenterFromUrl('?persona=x&stage=obs', SCREEN).kind).toBe('obs');
  });
  it('?stage=desktop: the desktop presenter on a feed stubbed from the screen (its taskbar from the work area)', () => {
    const p = presenterFromUrl('?stage=desktop', SCREEN);
    expect(p.kind).toBe('desktop');
    expect(p.declare({ widthPx: 2560, heightPx: 1440 }, 240).config.groundLinePx).toBe(48);
  });
  it('an unknown stage falls back to OBS', () => expect(presenterFromUrl('?stage=phone', SCREEN).kind).toBe('obs'));
  it('?stage=desktop with the app\'s live feed: the desktop presenter on that feed (not the screen stub)', () => {
    const feed = stubDesktopFeed({ widthPx: 1920, heightPx: 1080 }, { bottom: 60 });
    const p = presenterFromUrl('?stage=desktop', SCREEN, feed);
    expect(p.feed).toBe(feed);
    expect(p.declare({ widthPx: 1920, heightPx: 1080 }, 240).config.groundLinePx).toBe(60);
    expect(presenterFromUrl('?stage=obs', SCREEN, feed).kind).toBe('obs'); // the feed only matters on the desktop
  });
});

describe('presenterForManifest', () => {
  it('a v2 obs manifest gives its presenter; any other stage, or a v1 world, gives none', () => {
    for (const id of ['obs_stage_facecam', 'obs_stage_stone']) expect(presenterForManifest(world(id))?.kind, id).toBe('obs');
    expect(presenterForManifest(plainObsStage())?.kind).toBe('obs');
    const grass = { ...plainObsStage(), ground: { ...plainObsStage().ground, style: 'grass' } }; // a floor style carries through (the retired grass folder, inline)
    expect(presenterForManifest(grass)?.world?.ground.style).toBe('grass');
    expect(presenterForManifest({ ...world('obs_stage_stone'), stage: 'desktop' })).toBeNull();
    expect(isStageManifest(V1_WORLD)).toBe(false);
    expect(presenterForManifest(V1_WORLD)).toBeNull();
  });
});

describe('hasGeometry', () => {
  it('a world with no world.glb is listed with rel \'\': no geometry; a real asset URL has', () => {
    expect(hasGeometry('http://127.0.0.1:1420/api/avatar/library/asset?rel=')).toBe(false);
    expect(hasGeometry('')).toBe(false);
    expect(hasGeometry(undefined)).toBe(false);
    expect(hasGeometry('http://127.0.0.1:1420/api/avatar/library/asset?rel=worlds%2Fobs_stage_stone%2Fworld.glb')).toBe(true);
  });
});
