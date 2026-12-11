// The surface model (SURFACE contract, frozen): the ground (exactly one), ledges and perches, from the stage line (OBS),
// the manifest (the Stone world's face-cam top) and the desktop feed (visible window top runs, headroom, maximised or
// fullscreen giving none). Lengths in metres; a flat stage's surfaces are screen lines.
import { describe, it, expect } from 'vitest';
import { libraryWorld } from '../worlds.testkit.ts';
import { validateSurfaceSet } from '../../contracts/surface.ts';
import type { StageConfig } from '../../contracts/stage.ts';
import { stageFrame, type BodyMetrics } from './frame.ts';
import { buildSurfaces } from './surfaces.ts';
import type { DesktopWindow } from '../presenters/desktopPresenter.ts';

const BODY: BodyMetrics = { standingHeight: 0.692, feetY: 0, groundRadius: 0.58, air: null, length: 0.994 };
const MPU = 0.7117;
const stone = () => libraryWorld('obs_stage_stone');
const config = (over: Partial<StageConfig>): StageConfig => ({ presenter: 'obs', size: { widthPx: 1280, heightPx: 720 }, companionHeightPx: 240, groundLinePx: 0, ceilingPx: 0, edges: { left: 'open', right: 'open', top: 'open' }, ...over });
const frameFor = (c: StageConfig, flat: boolean, depth: [number, number] = [-0.25, 0.25]) => {
  const size = c.size as { widthPx: number; heightPx: number };
  return stageFrame({ sizePx: size, companionHeightPx: c.companionHeightPx, groundLinePx: c.groundLinePx, ceilingPx: c.ceilingPx, fovDeg: 28, depth, minAltitude: 0.3, body: BODY, flat });
};
const win = (id: string, x: number, y: number, width: number, height: number, z: number, more: Partial<DesktopWindow> = {}): DesktopWindow => ({ id, x, y, width, height, z, maximised: false, fullscreen: false, ...more });

describe('the OBS line', () => {
  it('one ground across the visible stage, its sides exits (open edges), a screen line on a flat stage', () => {
    const c = config({});
    const f = frameFor(c, true);
    const s = buildSurfaces({ frame: f, config: c, world: null, flat: true, metresPerUnit: MPU, body: BODY });
    expect(validateSurfaceSet(s.surfaces)).toEqual([]);
    expect(s.surfaces.map((x) => x.id)).toEqual(['ground']);
    const g = s.surfaces[0]!;
    expect(g).toMatchObject({ kind: 'ground', source: 'stage', y: 0, edges: { xMin: 'exit', xMax: 'exit' } });
    expect(g.x[1]).toBeCloseTo((f.visible.width / 2) * MPU, 9);
    expect(s.lines.get('ground')).toBe(720);
  });
});

describe('the Stone world (a manifest, not flat)', () => {
  it('the ground and the face-cam top perch from the manifest; no screen lines', () => {
    const c = config({ groundLinePx: 36 });
    const f = frameFor(c, false, [-0.3, 0.3]);
    const s = buildSurfaces({ frame: f, config: c, world: stone(), flat: false, metresPerUnit: MPU, body: BODY });
    expect(validateSurfaceSet(s.surfaces)).toEqual([]);
    expect(s.surfaces.map((x) => x.id)).toEqual(['ground', 'facecam_top']);
    expect(s.surfaces.find((x) => x.id === 'facecam_top')).toMatchObject({ kind: 'perch', y: 0.51 });
    expect(s.surfaces[0]!.x[1]).toBeCloseTo((f.visible.width / 2) * MPU, 9); // the stage widens the authored ground
    expect(s.lines.size).toBe(0);
  });
});

describe('the desktop (a fixture feed until the app\'s lands)', () => {
  const SCREEN = { widthPx: 2560, heightPx: 1440 };
  const c = config({ presenter: 'desktop', size: SCREEN, groundLinePx: 48, edges: { left: 'closed', right: 'closed', top: 'closed' } });
  const f = frameFor(c, true, [0, 0]);
  const windows = [
    win('a', 200, 500, 800, 600, 1),                 // under b at its top row from x 700: its run is 200..700
    win('b', 700, 350, 900, 700, 2),                 // on top: its whole top 700..1600
    win('max', 0, 0, 2560, 1392, 0, { maximised: true }),
    win('top', 1800, 40, 600, 400, 3),               // within one companion height of the top: no headroom
    win('slim', 1700, 900, 200, 300, 4),             // a top too short for the footprint
  ];
  const s = buildSurfaces({ frame: f, config: c, world: null, flat: true, metresPerUnit: MPU, body: BODY, desktop: { screen: SCREEN, windows } });

  it('the taskbar is the ground; visible top runs become ledges; maximised, no-headroom and too-short tops give none', () => {
    expect(validateSurfaceSet(s.surfaces)).toEqual([]);
    expect(s.surfaces.map((x) => x.id)).toEqual(['ground', 'window:a', 'window:b']);
    expect(s.surfaces[0]).toMatchObject({ source: 'taskbar', edges: { xMin: 'wall', xMax: 'wall' } });
    expect(s.notes.join()).toMatch(/top.*headroom/);
    expect(s.notes.join()).toMatch(/slim.*short/);
  });
  it('a ledge is the visible run of a window\'s top, as a screen line, higher on screen = higher up', () => {
    const a = s.surfaces.find((x) => x.id === 'window:a')!, b = s.surfaces.find((x) => x.id === 'window:b')!;
    expect(s.lines.get('window:a')).toBe(500);
    expect(s.lines.get('window:b')).toBe(350);
    expect(b.y).toBeGreaterThan(a.y);
    const ppu = f.pxPerUnit;
    expect(a.x[0]).toBeCloseTo(((200 - 1280) / ppu) * MPU, 9);
    expect(a.x[1]).toBeCloseTo(((700 - 1280) / ppu) * MPU, 9);
    expect(a.z).toEqual([0, 0]);
    expect(a.edges).toEqual({ xMin: 'drop', xMax: 'drop', zNear: 'drop', zFar: 'wall' });
  });
  it('a run shorter than two body lengths allows no walk; a longer one does', () => {
    expect(s.surfaces.find((x) => x.id === 'window:a')!.allows).not.toContain('walk'); // 500 px < 2 x 345 px
    expect(s.surfaces.find((x) => x.id === 'window:b')!.allows).toContain('walk');     // 900 px
  });
  it('a top split by a window above becomes two ledges', () => {
    const split = buildSurfaces({ frame: f, config: c, world: null, flat: true, metresPerUnit: MPU, body: BODY, desktop: { screen: SCREEN, windows: [win('wide', 100, 600, 2200, 500, 1), win('mid', 1000, 400, 400, 600, 2)] } });
    expect(split.surfaces.map((x) => x.id)).toEqual(['ground', 'window:wide:0', 'window:wide:1', 'window:mid']);
  });
});
