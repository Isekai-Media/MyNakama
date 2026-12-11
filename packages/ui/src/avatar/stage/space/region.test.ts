// A cheaper idle frame: on a stage with nothing to draw but the companion (the desktop, a bare
// OBS stage), the canvas is only a region around it, moved with it, and the camera renders that window of the full
// view (setViewOffset). Every pixel the companion covers lands where it would on the full canvas, at the same pixel
// ratio: nothing visible changes, and each frame is a small canvas instead of a 4K one.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { regionAt, regionSize, REGION_MARGIN_PX, type Rect } from './region.ts';

const S4K = { widthPx: 3840, heightPx: 2160 };

describe('the region (pure)', () => {
  const rect: Rect = { minX: 1000, maxX: 1200, minY: 1500, maxY: 1800 };
  it('its size holds every rect seen with the margin, rounded up, never more than the stage', () => {
    const s = regionSize([rect, { minX: 0, maxX: 260, minY: 0, maxY: 200 }], S4K);
    expect(s.w).toBeGreaterThanOrEqual(260 + 2 * REGION_MARGIN_PX);
    expect(s.h).toBeGreaterThanOrEqual(300 + 2 * REGION_MARGIN_PX);
    expect(s.w % 16).toBe(0);
    expect(regionSize([{ minX: 0, maxX: 9000, minY: 0, maxY: 9000 }], S4K)).toEqual({ w: 3840, h: 2160 });
  });
  it('it sits centred on the companion, clamped to the stage, and always holds the rect', () => {
    const size = regionSize([rect], S4K);
    const r = regionAt(rect, size, S4K);
    expect(r.x).toBeLessThanOrEqual(rect.minX); expect(r.x + r.w).toBeGreaterThanOrEqual(rect.maxX);
    expect(r.y).toBeLessThanOrEqual(rect.minY); expect(r.y + r.h).toBeGreaterThanOrEqual(rect.maxY);
    const edge = regionAt({ minX: 3700, maxX: 3830, minY: 2000, maxY: 2150 }, size, S4K);
    expect(edge.x + edge.w).toBe(3840); expect(edge.y + edge.h).toBe(2160);
    expect(Number.isInteger(r.x) && Number.isInteger(r.y)).toBe(true); // whole pixels: no resampling
  });
  it('the camera’s view offset puts every point exactly where the full view does (nothing visible changes)', () => {
    const full = new THREE.PerspectiveCamera(28, S4K.widthPx / S4K.heightPx, 0.1, 100);
    full.position.set(0.3, 1.1, 9); full.lookAt(0, 0.6, 0); full.updateMatrixWorld(); full.updateProjectionMatrix();
    const reg = full.clone();
    const r = regionAt(rect, regionSize([rect], S4K), S4K);
    reg.setViewOffset(S4K.widthPx, S4K.heightPx, r.x, r.y, r.w, r.h);
    reg.updateProjectionMatrix();
    for (const p of [[0, 0.6, 0], [0.4, 0.2, 0.25], [-0.3, 1.0, -0.2]] as const) {
      const a = new THREE.Vector3(...p).project(full), b = new THREE.Vector3(...p).project(reg);
      const page = { x: ((a.x + 1) / 2) * S4K.widthPx, y: ((1 - a.y) / 2) * S4K.heightPx };
      const inRegion = { x: r.x + ((b.x + 1) / 2) * r.w, y: r.y + ((1 - b.y) / 2) * r.h };
      expect(inRegion.x).toBeCloseTo(page.x, 6);
      expect(inRegion.y).toBeCloseTo(page.y, 6);
    }
  });
});
