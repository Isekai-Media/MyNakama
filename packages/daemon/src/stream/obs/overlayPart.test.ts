/** The OBS walls: the part of the overlay's picture a scene shows, from one scene item's transform. */
import { describe, expect, it } from 'vitest';
import type { ShownPart } from '@nakama/contracts/body';
import { OBS_READ_ONLY_REQUESTS } from './obsReader.js';
import { OverlayWalls, shownPart } from './overlayPart.js';

const FULL = { positionX: 0, alignment: 5, width: 1920, sourceWidth: 1920, scaleX: 1, rotation: 0, cropLeft: 0, cropRight: 0, boundsType: 'OBS_BOUNDS_NONE' };

describe('the shown part', () => {
  it('a full-canvas source shows all of it', () => {
    expect(shownPart(1920, FULL)).toBeNull();
    expect(shownPart(1920, { ...FULL, width: 2560, sourceWidth: 2560 })).toEqual([0, 0.75]); // a wider source hangs off the right
  });
  it('a source that hangs off the canvas shows the part that is on it', () => {
    expect(shownPart(1920, { ...FULL, positionX: -480 })).toEqual([0.25, 1]);
    expect(shownPart(1920, { ...FULL, positionX: 960, alignment: 0 })).toBeNull(); // centred on the canvas: all of it
    expect(shownPart(1920, { ...FULL, positionX: 2400, alignment: 6 })).toEqual([0, 0.75]); // its right edge is 480 past the canvas
    expect(shownPart(1920, { ...FULL, positionX: 480, width: 2880, scaleX: 1.5 })).toEqual([0, 0.5]); // scaled up, half is off the right
  });
  it('a cropped source shows what the crop leaves', () => {
    expect(shownPart(1920, { ...FULL, cropLeft: 480, cropRight: 480, width: 960 })).toEqual([0.25, 0.75]);
    expect(shownPart(1920, { ...FULL, cropLeft: 480, boundsType: 'OBS_BOUNDS_STRETCH', boundsWidth: 1920 })).toEqual([0.25, 1]);
  });
  it('what it cannot tell, or a sliver, reads as all of it', () => {
    for (const t of [null, {}, { ...FULL, rotation: 12 }, { ...FULL, scaleX: -1 }, { ...FULL, boundsType: 'OBS_BOUNDS_SCALE_INNER', boundsWidth: 800 },
      { ...FULL, positionX: 5000 }, { ...FULL, positionX: -1800 }, { ...FULL, sourceWidth: 0 }, { ...FULL, positionX: 'x' }]) {
      expect(shownPart(1920, t)).toBeNull();
    }
  });
  it('the three reads it needs are on the read-only list, and nothing that writes is', () => {
    for (const r of ['GetSceneList', 'GetVideoSettings', 'GetSceneItemList', 'GetInputSettings']) expect(OBS_READ_ONLY_REQUESTS).toContain(r);
    expect(OBS_READ_ONLY_REQUESTS.every((r) => r.startsWith('Get'))).toBe(true);
  });
});

describe('the walls kept current', () => {
  it('reads never overlap: a change during a read is read once more, and the last answer is the one handed on', async () => {
    const answers: ShownPart[] = [[0.25, 1], null], shown: ShownPart[] = [];
    let reads = 0, release: (() => void) | null = null;
    const walls = new OverlayWalls({
      connection: () => ({ url: 'ws://127.0.0.1:4455', password: null }), overlayUrl: 'http://127.0.0.1:7700/overlay', shown: (p) => shown.push(p),
      read: async () => { const a = answers[reads++] ?? null; if (reads === 1) await new Promise<void>((r) => { release = r; }); return a; },
    });
    const first = walls.refresh();
    void walls.refresh(); void walls.refresh();
    await Promise.resolve();
    release!();
    await first;
    expect(reads).toBe(2);
    expect(shown).toEqual([[0.25, 1], null]);
    walls.clear();
    expect(shown.at(-1)).toBeNull();
  });
});
