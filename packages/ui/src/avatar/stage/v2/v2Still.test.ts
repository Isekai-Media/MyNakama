// The idle canvas (C8): what "still" means for a v2 body that always breathes (v2Still.ts). Rule 1 is invisible and
// always on (nothing moves more than a pixel between two frames); rule 2 is the desk's idle rate, only where one is set.
import { describe, expect, it } from 'vitest';
import { SETTLE_S, V2Pace, v2Strict, v2Wants, type V2PaceRates, type V2Reading } from './v2Still.ts';

const STRICT: V2PaceRates = { stepPx: 1, restFps: 10, measuredMaxFps: 30, idleFps: null };
const DESK: V2PaceRates = { ...STRICT, idleFps: 15 };
const at = (motionPxPerSecond: number, over: Partial<V2Reading> = {}): V2Reading => ({ travelling: false, oneShot: false, reacting: false, speaking: false, thinking: false, showing: false, motionPxPerSecond, ...over });

describe('rule 1, the invisible rule (a stream)', () => {
  it('a sit, a lie, a sleep (the fox measured 5 to 11 px/s at 300 px tall) rests when nothing moves more than a pixel a frame at the resting rate', () => {
    expect(v2Strict(at(7), STRICT)).toBe('rest');
    expect(v2Strict(at(10), STRICT)).toBe('rest');
    expect(v2Strict(at(11), STRICT)).toBe('fidget');
  });
  it('a standing fox (its tail tip measured 46 px/s at the median, 160 at the 90th) is never slowed: full rate', () => {
    expect(v2Strict(at(46), STRICT)).toBe('v2-move');
    expect(v2Strict(at(160), STRICT)).toBe('v2-move');
    expect(v2Strict(at(25), STRICT)).toBe('fidget');
  });
  it('with no idle rate set, rule 1 is the whole answer', () => {
    for (const m of [0, 7, 25, 46, 400]) expect(v2Wants(at(m), STRICT).mode).toBe(v2Strict(at(m), STRICT));
    expect(v2Wants(at(7), STRICT).restFps).toBe(10);
  });
});

describe('full rate whatever the joints measure', () => {
  for (const busy of ['travelling', 'reacting', 'speaking', 'thinking', 'showing'] as const) {
    it(`${busy}: full rate, with or without an idle rate`, () => {
      expect(v2Wants(at(0, { [busy]: true }), STRICT).mode).toBe('v2-move');
      expect(v2Wants(at(0, { [busy]: true }), DESK).mode).toBe('v2-move');
    });
  }
});

describe('rule 2, the idle rate (the desk)', () => {
  it('holding a posture it is drawn at the idle rate, however its tail swings', () => {
    expect(v2Wants(at(160), DESK)).toEqual({ mode: 'rest', restFps: 15 });
    expect(v2Wants(at(46), DESK)).toEqual({ mode: 'rest', restFps: 15 });
  });
  it('a one-shot in place (a fidget) is drawn at the measured ceiling at most, lower when its motion allows', () => {
    expect(v2Wants(at(400, { oneShot: true }), DESK).mode).toBe('fidget');
    expect(v2Wants(at(7, { oneShot: true }), DESK).mode).toBe('rest');
  });
  it('slow enough for rule 1, it is drawn at the lower of the two rates', () => {
    expect(v2Wants(at(7), DESK)).toEqual({ mode: 'rest', restFps: 10 });
    expect(v2Wants(at(7), { ...DESK, idleFps: 5 })).toEqual({ mode: 'rest', restFps: 5 });
  });
});

describe('the pace: up at once, down after a calm', () => {
  it('starts at full rate and comes down only after SETTLE_S of calm', () => {
    const p = new V2Pace();
    expect(p.step(0.1, at(7), STRICT).mode).toBe('v2-move');
    expect(p.step(SETTLE_S - 0.1 - 0.01, at(7), STRICT).mode).toBe('v2-move');
    expect(p.step(0.02, at(7), STRICT).mode).toBe('rest');
    expect(p.still).toBe(true);
  });
  it('the update it starts to move in is at full rate', () => {
    const p = new V2Pace();
    p.step(1, at(7), STRICT); p.step(1, at(7), STRICT);
    expect(p.mode).toBe('rest');
    expect(p.step(1 / 60, at(7, { travelling: true }), STRICT).mode).toBe('v2-move');
  });
  it('a tail that crosses the line now and then does not flip the cadence: it comes down to the dearest pace of the calm', () => {
    const p = new V2Pace();
    p.step(1, at(400), STRICT);
    const seen: string[] = [];
    for (let i = 0; i < 30; i++) seen.push(p.step(0.05, at(i % 4 === 0 ? 25 : 7), STRICT).mode);
    expect(seen.slice(0, 9).every((m) => m === 'v2-move')).toBe(true);
    expect(seen.slice(10).every((m) => m === 'fidget')).toBe(true); // never down to rest while the tail keeps crossing
  });
  it('a rest drawn at the idle rate comes down to the resting rate only after a calm, and goes back up at once', () => {
    const p = new V2Pace();
    p.step(1, at(46), DESK); p.step(1, at(46), DESK);
    expect(p.step(0.1, at(46), DESK)).toEqual({ mode: 'rest', restFps: 15 });
    expect(p.step(0.1, at(7), DESK).restFps).toBe(15);
    expect(p.step(SETTLE_S, at(7), DESK).restFps).toBe(10);
    expect(p.step(0.1, at(46), DESK).restFps).toBe(15);
  });
});
