// The studio camera's move (previewCamera.ts), pure: the orbit's sign and clamp, the pan in stage pixels (the scene
// follows the cursor), the dolly's limits relative to the layout, and the camera never inside the companion.
import { describe, it, expect } from 'vitest';
import { applyCameraMove, cameraAxes, cameraPosition, DOLLY_MAX, DOLLY_MIN, PHI_MIN, AVOID_MARGIN, type MoveContext, type OrbitState } from './previewCamera.ts';

const LAYOUT: OrbitState = { theta: 0, phi: Math.PI / 2, radius: 10, target: { x: 0, y: 1, z: 0 } };
const CTX: MoveContext = { fovDeg: 30, stageHeightPx: 1080, layoutDistance: 10, avoid: null };

describe('the studio camera move', () => {
  it('orbit adds to theta and phi (the right-drag sign), phi clamped away from the poles', () => {
    const s = applyCameraMove(LAYOUT, { orbit: [0.3, -0.2] }, CTX);
    expect(s.theta).toBeCloseTo(0.3, 12);
    expect(s.phi).toBeCloseTo(Math.PI / 2 - 0.2, 12);
    expect(applyCameraMove(LAYOUT, { orbit: [0, -10] }, CTX).phi).toBe(PHI_MIN);
    expect(applyCameraMove(LAYOUT, { orbit: [0, 10] }, CTX).phi).toBe(Math.PI - PHI_MIN);
    expect(s.target).toEqual(LAYOUT.target); // the target and the distance hold
    expect(s.radius).toBe(10);
  });

  it('pan moves the target against the cursor at 2 d tan(fov/2) / stage height per pixel, so the scene follows it', () => {
    const perPx = (2 * 10 * Math.tan((15 * Math.PI) / 180)) / 1080;
    const right = applyCameraMove(LAYOUT, { pan: [100, 0] }, CTX);
    expect(right.target.x).toBeCloseTo(-100 * perPx, 12); // at theta 0 the camera's right is +x: the target goes -x
    expect(right.target.y).toBeCloseTo(1, 12);
    const down = applyCameraMove(LAYOUT, { pan: [0, 50] }, CTX);
    expect(down.target.y).toBeCloseTo(1 + 50 * perPx, 12); // cursor down, the scene down: the target goes up
    // Orbited a quarter, the camera's right is -z: pan follows the camera's axes, not the world's.
    const q = applyCameraMove({ ...LAYOUT, theta: Math.PI / 2 }, { pan: [100, 0] }, CTX);
    expect(q.target.x).toBeCloseTo(0, 12);
    expect(q.target.z).toBeCloseTo(100 * perPx, 12);
  });

  it('dolly multiplies the distance inside [DOLLY_MIN, DOLLY_MAX] times the layout distance', () => {
    expect(applyCameraMove(LAYOUT, { dolly: 0.5 }, CTX).radius).toBeCloseTo(5, 12);
    expect(applyCameraMove(LAYOUT, { dolly: 0.01 }, CTX).radius).toBeCloseTo(DOLLY_MIN * 10, 12);
    expect(applyCameraMove(LAYOUT, { dolly: 100 }, CTX).radius).toBeCloseTo(DOLLY_MAX * 10, 12);
    expect(applyCameraMove(LAYOUT, { dolly: -2 }, CTX).radius).toBe(10); // nonsense is ignored
  });

  it('never inside the companion: the distance grows along its ray past the companion\'s sphere, over any move', () => {
    const avoid = { center: { x: 0, y: 1, z: 0 }, radius: 3 }; // the companion around the target
    const ctx = { ...CTX, avoid };
    const s = applyCameraMove(LAYOUT, { dolly: 0.01 }, ctx);
    expect(s.radius).toBeCloseTo(3 + AVOID_MARGIN, 9);
    for (const move of [{ orbit: [1, 0.5] as [number, number], dolly: 0.01 }, { pan: [400, -300] as [number, number], dolly: 0.01 }]) {
      const m = applyCameraMove(LAYOUT, move, ctx), p = cameraPosition(m);
      expect(Math.hypot(p.x - avoid.center.x, p.y - avoid.center.y, p.z - avoid.center.z)).toBeGreaterThanOrEqual(3 + AVOID_MARGIN - 1e-9);
    }
    // A sphere bigger than the dolly's ceiling: never inside wins.
    expect(applyCameraMove(LAYOUT, {}, { ...CTX, avoid: { center: LAYOUT.target, radius: 50 } }).radius).toBeCloseTo(50 + AVOID_MARGIN, 9);
  });

  it('a move with non-finite parts changes nothing, and the input state is never mutated', () => {
    const before = structuredClone(LAYOUT);
    expect(applyCameraMove(LAYOUT, { orbit: [Number.NaN, 0], pan: [Infinity, 0], dolly: Number.NaN }, CTX)).toEqual(LAYOUT);
    expect(LAYOUT).toEqual(before);
  });

  it('the axes match the position: right is horizontal and up is perpendicular to the view', () => {
    const s = { ...LAYOUT, theta: 0.7, phi: 1.1 }, { right, up } = cameraAxes(s), p = cameraPosition(s);
    const view = { x: s.target.x - p.x, y: s.target.y - p.y, z: s.target.z - p.z };
    expect(right.y).toBe(0);
    expect(right.x * view.x + right.z * view.z).toBeCloseTo(0, 12);
    expect(up.x * view.x + up.y * view.y + up.z * view.z).toBeCloseTo(0, 12);
    expect(up.y).toBeGreaterThan(0);
  });
});
