// What the companion looks at (LOOK_AT.md § Targets), pure: the cursor on the stage plane at the companion's depth, the
// user (the render camera), the streamer's webcam, a named point, or nothing, by the contract's priority.
import { describe, it, expect } from 'vitest';
import { stageFrame, project, type BodyMetrics } from '../stage/space/frame.ts';
import { GazeTargets, stageToDepth, CURSOR_WAKE_RADIUS_PX } from './gazeTargets.ts';

const BODY: BodyMetrics = { standingHeight: 0.68, feetY: 0, groundRadius: 0.5, standRadius: 0.3, air: null };
const F = stageFrame({ sizePx: { widthPx: 1280, heightPx: 720 }, companionHeightPx: 240, groundLinePx: 72, ceilingPx: 0, fovDeg: 28, depth: [-0.25, 0.25], minAltitude: 0.3, body: BODY });

describe('the cursor on the stage', () => {
  it('maps to a world point at the companion\'s depth that projects back onto the cursor', () => {
    for (const z of [-0.2, 0, 0.2]) {
      const p = stageToDepth(F, 900, 200, z);
      expect(p.z).toBe(z);
      const back = project(F, p);
      expect(back.x).toBeCloseTo(900, 6);
      expect(back.y).toBeCloseTo(200, 6);
    }
  });
});

describe('the priority', () => {
  const at = { x: 0.4, z: 0.1 };
  it('a point beats being spoken to, which beats a recent cursor, which beats nothing', () => {
    const g = new GazeTargets('desktop');
    expect(g.resolve(0, F, at).kind).toBe('none');
    g.mouse(640, 300, 1000);
    expect(g.resolve(1500, F, at).kind).toBe('mouse');
    expect(g.resolve(1000 + 2001, F, at).kind).toBe('none'); // the cursor still for more than 2 s
    g.mouse(641, 300, 4000); // it moved (a polled cursor that stays put is still)
    g.spokenTo(true);
    expect(g.resolve(4100, F, at).kind).toBe('user');
    g.point({ x: 1, y: 0.2, z: 0 });
    expect(g.resolve(4100, F, at)).toEqual({ kind: 'point', at: { x: 1, y: 0.2, z: 0 }, roll: false });
    g.point(null);
    g.spokenTo(false);
    expect(g.resolve(4100, F, at).kind).toBe('mouse');
  });
  it('spoken to: the user on the desktop, the webcam on the streamer profile, with the tilt', () => {
    const desk = new GazeTargets('desktop'), stream = new GazeTargets('streamer');
    desk.spokenTo(true); stream.spokenTo(true);
    const u = desk.resolve(0, F, at), c = stream.resolve(0, F, at);
    expect(u).toEqual({ kind: 'user', at: { x: 0, y: F.cameraY, z: F.distance }, roll: true });
    // The webcam: the top edge's centre by default, at the render camera's distance.
    expect(c.kind).toBe('camera');
    if (c.kind !== 'camera') return;
    expect(c.at.z).toBe(F.distance);
    expect(c.at.x).toBeCloseTo(stageToDepth(F, 640, 0, 0).x, 9);
    expect(c.at.y).toBeCloseTo(stageToDepth(F, 640, 0, 0).y, 9);
    expect(c.roll).toBe(true);
  });
  it('a forced target (the lookAt command) wins until cleared; none is a choice too', () => {
    const g = new GazeTargets('desktop');
    g.mouse(10, 10, 0);
    g.force('none');
    expect(g.resolve(100, F, at).kind).toBe('none');
    g.force('user');
    expect(g.resolve(100, F, at).kind).toBe('user');
    g.force(null);
    expect(g.resolve(100, F, at).kind).toBe('mouse');
  });
});

describe('a cursor wakes the frames only near the companion', () => {
  it('within the named radius of its screen box: yes; far: no', () => {
    const g = new GazeTargets('desktop'), box = { minX: 600, maxX: 700, minY: 400, maxY: 640 };
    expect(g.near(650, 500, box)).toBe(true);
    expect(g.near(700 + CURSOR_WAKE_RADIUS_PX - 1, 500, box)).toBe(true);
    expect(g.near(700 + CURSOR_WAKE_RADIUS_PX + 1, 500, box)).toBe(false);
    expect(g.near(10, 10, box)).toBe(false);
  });
});
