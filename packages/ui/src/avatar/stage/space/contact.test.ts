// Standing on a screen line by the paws (world's desktop note): the companion meets a line (the OBS ground, the taskbar,
// a window's top) by its contact points' lowest projection on screen, not by its origin.
import { describe, it, expect } from 'vitest';
import { stageFrame, project, type BodyMetrics } from './frame.ts';
import { liftToLine, lineY } from './contact.ts';

const BODY: BodyMetrics = { standingHeight: 0.68, feetY: 0, groundRadius: 0.5, air: null };
const frame = stageFrame({ sizePx: { widthPx: 1280, heightPx: 720 }, companionHeightPx: 240, groundLinePx: 48, ceilingPx: 0, fovDeg: 28, depth: [0, 0], minAltitude: 0, body: BODY, flat: true });

describe('liftToLine', () => {
  it('contacts on the stage plane at the feet stand exactly on the ground line with no lift', () => {
    expect(liftToLine(frame, [{ x: 0, y: 0, z: 0 }, { x: 0.2, y: 0, z: 0 }], 720 - frame.groundLinePx)).toBeCloseTo(0, 9);
  });
  it('a paw nearer the camera projects lower: the companion rises until that paw sits on the line, the others above it', () => {
    const paws = [{ x: -0.1, y: 0, z: 0.2 }, { x: 0.1, y: 0, z: 0.2 }, { x: -0.1, y: 0, z: -0.2 }, { x: 0.1, y: 0, z: -0.2 }];
    const line = 720 - frame.groundLinePx;
    const lift = liftToLine(frame, paws, line);
    expect(lift).toBeGreaterThan(0);
    const ys = paws.map((p) => project(frame, { ...p, y: p.y + lift }).y);
    expect(Math.max(...ys)).toBeCloseTo(line, 6);
    expect(ys.filter((y) => y < line - 1)).toHaveLength(2);
    // Placed by its origin the near paws would sink below the line (world's ~10 px at 720p).
    expect(project(frame, paws[0]!).y - line).toBeGreaterThan(0);
  });
  it('any line on screen: a window top 300 px from the top', () => {
    const lift = liftToLine(frame, [{ x: 0, y: 0, z: 0 }], 300);
    expect(project(frame, { x: 0, y: lift, z: 0 }).y).toBeCloseTo(300, 6);
    expect(lineY(frame, 300)).toBeCloseTo(lift, 9);
  });
});

describe('a flat stage keeps its declared ground line', () => {
  it('flat: no raise (the paws meet the line instead); not flat: raised as before', () => {
    expect(frame.groundLinePx).toBe(48);
    const raised = stageFrame({ sizePx: { widthPx: 1280, heightPx: 720 }, companionHeightPx: 240, groundLinePx: 0, ceilingPx: 0, fovDeg: 28, depth: [-0.25, 0.25], minAltitude: 0, body: BODY });
    expect(raised.groundLinePx).toBeGreaterThan(0);
  });
});
