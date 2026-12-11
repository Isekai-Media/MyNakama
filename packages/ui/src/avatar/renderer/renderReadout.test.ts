// M1: the render readout — what a frame costs, in one log line a seat can read without driving the window.
import { describe, expect, it } from 'vitest';
import { DrawTimes, FPS_LOW_WINDOW_MS, FPS_WINDOW_MS, READOUT_WINDOW_MS, readRender, readoutLine } from './renderReadout.ts';

describe('DrawTimes (the last 10 s of draw times)', () => {
  it('mean and worst over the window; a sample older than the window drops out', () => {
    const t = new DrawTimes();
    expect(t.stats(0)).toEqual({ mean: 0, worst: 0, n: 0, fps: 0, lowFps: 0 });
    t.note(0, 4);
    t.note(1000, 1);
    t.note(2000, 1);
    expect(t.stats(2000)).toMatchObject({ mean: 2, worst: 4, n: 3 });
    // 10 s after the first sample it is no longer in the window: the 4 ms worst is gone.
    expect(t.stats(READOUT_WINDOW_MS + 1)).toMatchObject({ mean: 1, worst: 1, n: 2 });
    expect(t.stats(READOUT_WINDOW_MS * 3).n).toBe(0);
  });

  it('a non-finite or negative time is not a sample', () => {
    const t = new DrawTimes();
    t.note(0, Number.NaN);
    t.note(0, -1);
    t.note(0, Infinity);
    expect(t.stats(0).n).toBe(0);
  });
});

describe('readRender and readoutLine', () => {
  const info = { render: { calls: 2, triangles: 29989 }, memory: { textures: 4, geometries: 3 } };

  it('reads three.js info, the canvas and the setup into one record', () => {
    const r = readRender(info, { width: 630, height: 450 }, 1.5, { mean: 0.42, worst: 1.3, n: 120, fps: 12, lowFps: 9 }, { antialias: false });
    expect(r).toEqual({
      draws: 2, triangles: 29989, textures: 4, geometries: 3,
      canvas: '630x450', canvasPixels: 283500, pixelRatio: 1.5,
      meanMs: 0.42, worstMs: 1.3, samples: 120, msaa: false, lowPower: false, fps: 12, lowFps: 9,
    });
  });

  it('a renderer with no info (a test double) reads as zeros, never throws', () => {
    const r = readRender(undefined, { width: 0, height: 0 }, 1, { mean: 0, worst: 0, n: 0, fps: 0, lowFps: 0 }, { antialias: true, powerPreference: 'low-power' });
    expect(r.draws).toBe(0);
    expect(r.textures).toBe(0);
    expect(r.msaa).toBe(true);
    expect(r.lowPower).toBe(true);
  });

  it('the line names every field and why it was written', () => {
    const r = readRender(info, { width: 630, height: 450 }, 1.5, { mean: 0.42, worst: 1.3, n: 120, fps: 12, lowFps: 9 }, { antialias: false });
    const line = readoutLine(r, 'companion load');
    expect(line).toBe('render readout (companion load): draws 2, triangles 29989, textures 4, geometries 3, canvas 630x450 (283500 px), pixel ratio 1.5, draw mean 0.420 ms worst 1.300 ms over 10 s (120 draws), msaa off, power default');
  });
});

// The FPS counter, stage 1 (2026-12-10): the rate and the recent low, from the draw times the readout already keeps. A
// fake clock: `note(now, ms)` takes the time. `fps` counts the draws of the last `FPS_WINDOW_MS`; `lowFps` is
// `1000 /` the longest gap between draws over the last `FPS_LOW_WINDOW_MS` (the gap from the last draw to now included).
describe('DrawTimes: the frame rate and its recent low (the FPS counter, stage 1)', () => {
  const FRAME = 1000 / 60;
  /** Draws at 60 fps from `from` until `to` (inclusive), skipping the frames in `missed`; the last draw's time. */
  function drawSixty(t: DrawTimes, from: number, to: number, missed: number[] = []): number {
    let last = from;
    for (let i = 0; from + i * FRAME <= to + 1e-9; i++) {
      if (missed.includes(i)) continue;
      last = from + i * FRAME;
      t.note(last, 0.5);
    }
    return last;
  }

  it('the windows are one second for the rate and five for the low', () => {
    expect(FPS_WINDOW_MS).toBe(1_000);
    expect(FPS_LOW_WINDOW_MS).toBe(5_000);
  });

  it('a steady 60 reads 60 and low 60', () => {
    const t = new DrawTimes();
    const last = drawSixty(t, 0, 3000);
    const { fps, lowFps } = t.rate(last);
    expect(Math.abs(fps - 60)).toBeLessThanOrEqual(1);
    expect(Math.abs(lowFps - 60)).toBeLessThanOrEqual(1);
    // The readout's stats carry the same two numbers (what renderReadout() hands the page).
    expect(t.stats(last)).toMatchObject({ fps, lowFps });
  });

  it('one missed frame reads low 30 for five seconds, then recovers to 60', () => {
    const t = new DrawTimes();
    // 60 fps for 8 s, one frame missed at 2 s (frame 120): one 33 ms gap.
    const missedAt = 120 * FRAME;
    drawSixty(t, 0, 8000, [120]);
    const healed = missedAt + FRAME; // the draw that ends the gap
    for (const now of [healed + 10, healed + 1000, healed + 4000, healed + FPS_LOW_WINDOW_MS - 10]) {
      const at = Math.floor((now) / FRAME) * FRAME; // read on a draw, as the page's reader lands between draws
      expect(t.rate(at).lowFps, `at ${Math.round(at)} ms`).toBe(30);
    }
    // Five seconds after the gap ended it is out of the window: the low is the steady 60 again.
    const after = Math.ceil((healed + FPS_LOW_WINDOW_MS) / FRAME) * FRAME;
    expect(Math.abs(t.rate(after).lowFps - 60)).toBeLessThanOrEqual(1);
    // And the rate itself only dipped for the second that held the gap.
    expect(Math.abs(t.rate(after).fps - 60)).toBeLessThanOrEqual(1);
  });

  it('no draws reads 0 and 0', () => {
    const t = new DrawTimes();
    expect(t.rate(0)).toEqual({ fps: 0, lowFps: 0 });
    expect(t.rate(123_456)).toEqual({ fps: 0, lowFps: 0 });
  });

  it('the windows drop old samples: the rate empties after a second, the low after five', () => {
    const t = new DrawTimes();
    const last = drawSixty(t, 0, 2000);
    // Drawing stopped (a companion held still): half a second on, the gap since the last draw is the low.
    expect(t.rate(last + 500).lowFps).toBe(2);
    expect(t.rate(last + FPS_WINDOW_MS + 1).fps).toBe(0); // 1 ms past the edge: the float clock's noise is not the rule
    expect(t.rate(last + FPS_WINDOW_MS - 1).fps).toBeGreaterThan(0);
    // Nothing drawn in the last five seconds: 0, not a stale number.
    expect(t.rate(last + FPS_LOW_WINDOW_MS)).toEqual({ fps: 0, lowFps: 0 });
    // A new burst 20 s on: the rate counts only the new draws. The rest before it is a gap between two draws that ends
    // inside the low's window (its first draw is long out of the readout's 10 s), so the low reads 0 for five seconds.
    const start = last + 20_000;
    const back = drawSixty(t, start, start + 7000);
    const oneIn = Math.floor(1000 / FRAME) * FRAME + start;
    expect(Math.abs(t.rate(oneIn).fps - 60)).toBeLessThanOrEqual(1);
    expect(t.rate(oneIn).lowFps).toBe(0);
    expect(Math.abs(t.rate(back).fps - 60)).toBeLessThanOrEqual(1);
    expect(Math.abs(t.rate(back).lowFps - 60)).toBeLessThanOrEqual(1);
  });

  it('readRender carries the rate and the low; the log line keeps its head', () => {
    const r = readRender(undefined, { width: 1, height: 1 }, 1, { mean: 0, worst: 0, n: 0, fps: 31, lowFps: 15 }, { antialias: true });
    expect(r.fps).toBe(31);
    expect(r.lowFps).toBe(15);
    expect(readoutLine(r, 'debug')).toMatch(/^render readout \(debug\): /);
  });
});
