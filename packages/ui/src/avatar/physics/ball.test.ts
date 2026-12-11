// The ball's physics, pure: a sphere on the world's surfaces in metres, from the manifest's
// `props[].physics` as the world package tuned it (the meadow ball: a 0.6 m/s nudge rolls about 0.37 m and stops in about
// 1.22 s; dropped from the companion's head height, 0.40 m, it bounces two or three times, 12.2 / 4.4 / 1.6 cm by the
// e^2 law), kept in play by the frame's sides, asleep (no work, no frames) once it stops.
import { describe, it, expect } from 'vitest';
import { BallBody, nudgeSpeed, type BallWorld } from './ball.ts';

const MEADOW = { massKg: 0.06, radiusM: 0.06, bounce: 0.6, friction: 0.6, rollingResistance: 0.05 };
const FLAT: BallWorld = { supportAt: () => 0, walls: { x: [-3, 3], z: [-0.4, 0.4] } };
const DT = 1 / 120;
const run = (b: BallBody, w: BallWorld, seconds: number, each?: (t: number) => void) => { let t = 0; for (; t < seconds && !b.asleep; t += DT) { b.step(DT, w); each?.(t); } return t; };

describe('the ball (meadow tuning)', () => {
  it('a 0.6 m/s nudge rolls about 0.37 m and stops in about 1.22 s, then sleeps', () => {
    const b = new BallBody(MEADOW, { x: 0, y: 0.06, z: 0 });
    b.nudge({ x: 1, z: 0 }, 0.6);
    const t = run(b, FLAT, 5);
    console.log(`ROLL: ${b.pos.x.toFixed(3)} m in ${t.toFixed(2)} s`);
    expect(b.pos.x).toBeCloseTo(0.367, 2);
    expect(t).toBeCloseTo(1.22, 1);
    expect(b.asleep).toBe(true);
    expect(b.pos.y).toBeCloseTo(0.06, 6);
  });

  it('dropped from 0.40 m it bounces two or three times (12.2 / 4.4 / 1.6 cm), then sleeps', () => {
    const b = new BallBody(MEADOW, { x: 0, y: 0.40, z: 0 });
    b.wake();
    const peaks: number[] = [];
    let last = b.pos.y, rising = false;
    run(b, FLAT, 5, () => { if (b.pos.y < last && rising) peaks.push(last - 0.06); rising = b.pos.y > last; last = b.pos.y; });
    const bounces = peaks.filter((h) => h >= 0.01);
    console.log(`BOUNCES: ${bounces.map((h) => (h * 100).toFixed(1)).join(' / ')} cm`);
    expect(bounces.length).toBeGreaterThanOrEqual(2);
    expect(bounces.length).toBeLessThanOrEqual(3);
    expect(bounces[0]!).toBeCloseTo(0.122, 2);
    expect(b.asleep).toBe(true);
  });

  it('kept in play: rolled hard at the frame’s side, it rebounds off it and stops inside', () => {
    const b = new BallBody(MEADOW, { x: 2.5, y: 0.06, z: 0 });
    b.nudge({ x: 1, z: 0 }, 2);
    let worst = -Infinity;
    run(b, FLAT, 10, () => { worst = Math.max(worst, b.pos.x + MEADOW.radiusM); });
    expect(worst).toBeLessThanOrEqual(FLAT.walls.x[1] + 1e-9);
    expect(b.asleep).toBe(true);
  });

  it('it rolls off a ledge and falls to the ground below', () => {
    const w: BallWorld = { supportAt: (x) => (x < 0.5 ? 0.32 : 0), walls: FLAT.walls };
    const b = new BallBody(MEADOW, { x: 0.3, y: 0.32 + 0.06, z: 0 });
    b.nudge({ x: 1, z: 0 }, 0.8);
    run(b, w, 6);
    expect(b.pos.y).toBeCloseTo(0.06, 6);
    expect(b.pos.x).toBeGreaterThan(0.5);
  });

  it('the nudge’s speed is the companion’s impulse over the ball’s mass (0.036 N s on 0.06 kg: 0.6 m/s)', () => {
    expect(nudgeSpeed(0.036, MEADOW)).toBeCloseTo(0.6, 9);
  });

  it('cheap: a step costs microseconds; asleep a step does nothing', () => {
    const b = new BallBody(MEADOW, { x: 0, y: 0.06, z: 0 });
    b.nudge({ x: 1, z: 0 }, 0.6);
    const n = 100_000, t0 = performance.now();
    for (let i = 0; i < n; i++) b.step(DT, FLAT);
    console.log(`BALL STEP: ${(((performance.now() - t0) * 1000) / n).toFixed(3)} us`);
    expect(b.asleep).toBe(true);
    expect(b.step(DT, FLAT)).toBe(false); // asleep: nothing moved
  });
});
