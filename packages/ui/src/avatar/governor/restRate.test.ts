// The idle canvas (C8): the resting rate as a number set while the governor runs (a v2 companion's pace hands it
// one each update, stage/v2Still.ts). The species' own numbers stay the default; a v1 companion never sets one.
import { describe, expect, it } from 'vitest';
import { FrameGovernor, GOVERNOR_DEFAULTS } from './frameGovernor.ts';

const g = () => new FrameGovernor(GOVERNOR_DEFAULTS);
const D = GOVERNOR_DEFAULTS;
const beats = (n: number, cap: number) => Math.ceil(n * 1000 / cap);

describe('the resting rate set while it runs', () => {
  it('under a cap, a resting behaviour checks on whole beats of the cap at the set rate; lifted, the species own again', () => {
    const gov = g();
    gov.setFrameCap(60);
    gov.frame(10_000, { mode: 'rest', motionPxPerSecond: 3 });
    const own = gov.delayMs(10_000);
    expect(own).toBe(beats(6, 60)); // 10 fps: the budget's beat
    expect(gov.setRestFps(15)).toBe(true);
    expect(gov.delayMs(10_000)).toBe(beats(4, 60));
    expect(gov.setRestFps(20)).toBe(true);
    expect(gov.delayMs(10_000)).toBe(beats(3, 60));
    expect(gov.setRestFps(null)).toBe(true);
    expect(gov.delayMs(10_000)).toBe(own);
  });
  it('uncapped, the set rate is the resting rate', () => {
    const gov = g();
    gov.frame(10_000, { mode: 'rest', motionPxPerSecond: 3 });
    gov.setRestFps(15);
    expect(gov.delayMs(10_000)).toBeCloseTo(1000 / 15, 6);
  });
  it('never above the cap; a measured behaviour that is not resting, and a full-cost one, are untouched', () => {
    const gov = g();
    gov.setFrameCap(30); gov.setRestFps(120);
    gov.frame(10_000, { mode: 'rest', motionPxPerSecond: 3 });
    expect(gov.delayMs(10_000)).toBe(beats(1, 30));
    gov.setFrameCap(60); gov.setRestFps(15);
    gov.frame(20_000, { mode: 'fidget', motionPxPerSecond: 300 });
    expect(gov.delayMs(20_000)).toBe(beats(2, 60));
    gov.frame(30_000, { mode: 'walk', motionPxPerSecond: 300 });
    expect(gov.fullRate(30_000)).toBe(true);
  });
  it('a refused rate changes nothing', () => {
    const gov = g();
    gov.setFrameCap(60); gov.setRestFps(15);
    for (const bad of [0, -1, Number.NaN, Infinity]) expect(gov.setRestFps(bad)).toBe(false);
    gov.frame(10_000, { mode: 'rest', motionPxPerSecond: 3 });
    expect(gov.delayMs(10_000)).toBe(beats(4, 60));
  });
  it('says the rates a body is judged against', () => {
    const gov = g();
    expect(gov.restMaxFps).toBe(D.restMaxFps);
    expect(gov.measuredMaxFps).toBe(D.measuredMaxFps);
  });
});
