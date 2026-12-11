/**
 * The stage hand-off (slice B; the type frozen): for the LIVE OBS scene,
 * its visible sources that carry a mark, with their rect in OBS canvas pixels. Empty when OBS is unreachable or nothing
 * is marked. The overlay page tells the stage only when that changes.
 */
import { describe, expect, it, vi } from 'vitest';
import type { ObsSceneSnapshot, ObsSceneSources } from '@nakama/contracts/obs';
import { deliverMarked, stageMarkedSources } from './overlayMarks.ts';

const rect = (x: number) => ({ x, y: 900, w: 400, h: 225 });
const sources: ObsSceneSources = {
  scene: 'Live',
  canvas: { w: 2560, h: 1440 },
  sources: [
    { id: 1, name: 'Game', rect: rect(0), visible: true },
    { id: 2, name: 'Face Cam', rect: rect(2100), visible: true },
    { id: 3, name: 'Alert Box', rect: rect(1000), visible: true },
    { id: 4, name: 'Hidden Box', rect: rect(10), visible: false },
  ],
};
const snap = (over: Partial<ObsSceneSnapshot> = {}): ObsSceneSnapshot => ({
  revision: 3, state: 'connected', scene: 'Live', scenes: ['Live', 'BRB'], behaviour: 'default', mapping: {}, live: false, recording: false, energies: {}, sources, ...over,
});
const marks = { Live: { 'Face Cam': 'perch', 'Alert Box': 'obstacle', 'Hidden Box': 'obstacle', Gone: 'perch' }, BRB: { Game: 'obstacle' } } as const;

describe('the marked sources of the live scene', () => {
  it('only visible, marked sources of the live scene, OBS order, with their rect and the OBS canvas', () => {
    expect(stageMarkedSources(snap(), marks)).toEqual({
      scene: 'Live',
      canvas: { w: 2560, h: 1440 },
      marked: [
        { name: 'Face Cam', mark: 'perch', rect: rect(2100) },
        { name: 'Alert Box', mark: 'obstacle', rect: rect(1000) },
      ],
    });
  });

  it('OBS unreachable, no sources yet, or another scene\'s list: an empty hand-off, never a crash', () => {
    expect(stageMarkedSources(snap({ state: 'unknown', scene: null, sources: undefined, problem: 'unreachable' }), marks))
      .toEqual({ scene: '', canvas: { w: 0, h: 0 }, marked: [] });
    expect(stageMarkedSources(snap({ sources: undefined }), marks)).toEqual({ scene: 'Live', canvas: { w: 0, h: 0 }, marked: [] });
    expect(stageMarkedSources(snap({ scene: 'BRB' }), marks)).toEqual({ scene: 'BRB', canvas: { w: 0, h: 0 }, marked: [] });
    expect(stageMarkedSources(null, marks).marked).toEqual([]);
    expect(stageMarkedSources(snap(), undefined).marked).toEqual([]);
  });

  it('a broken source or mark from outside is skipped; a name is a lookup key only (no prototype reads)', () => {
    const odd = { ...sources, sources: [...sources.sources, { id: 5, name: 'Bad', rect: { x: Number.NaN, y: 0, w: 1, h: 1 }, visible: true }, { id: 6, name: 'constructor', rect: rect(5), visible: true }] };
    const out = stageMarkedSources(snap({ sources: odd }), { Live: { Bad: 'perch', 'Face Cam': 'wall' as never } });
    expect(out.marked).toEqual([]);
    expect(stageMarkedSources(snap({ scene: 'toString', sources: { ...sources, scene: 'toString' } }), {}).marked).toEqual([]);
  });
});

describe('telling the stage', () => {
  it('tells the stage once per change, and nothing on a build without the hook or before ready', () => {
    const setMarkedSources = vi.fn();
    let last = deliverMarked({ setMarkedSources }, null, snap(), marks, true);
    last = deliverMarked({ setMarkedSources }, last, snap({ revision: 4 }), marks, true);
    expect(setMarkedSources).toHaveBeenCalledTimes(1);
    last = deliverMarked({ setMarkedSources }, last, snap(), { Live: { 'Face Cam': 'perch' } }, true);
    expect(setMarkedSources).toHaveBeenCalledTimes(2);
    expect(setMarkedSources.mock.calls[1]![0].marked).toEqual([{ name: 'Face Cam', mark: 'perch', rect: rect(2100) }]);
    expect(deliverMarked({ setMarkedSources }, null, snap(), marks, false)).toBeNull();
    expect(deliverMarked({}, null, snap(), marks, true)).toBeNull();
    expect(setMarkedSources).toHaveBeenCalledTimes(2);
  });
});
