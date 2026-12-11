// The governor's first cut: render on demand. A behaviour whose cost is `full` (travel, flight, an alert's
// reaction) draws every display frame; a `measured` one (rest loops, fidgets, edges) draws just often enough that nothing
// moves more than `stepPx` on screen between frames, never below the idle floor nor above its ceiling. Commands, input
// and camera changes wake it to full rate for a while; dormant draws nothing until woken.
import { describe, it, expect } from 'vitest';
import { FrameGovernor, GOVERNOR_DEFAULTS, GRID_RESET_MS, MOVED_PX, WAKE_AHEAD, nextDue, resolveGovernor, validateGovernor, waitUntil } from './frameGovernor.ts';

const g = () => new FrameGovernor(GOVERNOR_DEFAULTS);
const D = GOVERNOR_DEFAULTS;

describe('FrameGovernor', () => {
  it('a full-cost behaviour draws every display frame', () => {
    for (const mode of ['walk', 'fly', 'hover', 'takeoff', 'land', 'interrupt']) {
      const gov = g();
      gov.frame(10_000, { mode, motionPxPerSecond: 0 });
      expect(gov.delayMs(10_000), mode).toBe(0);
    }
  });

  it('a measured behaviour at rest is capped at the idle floor', () => {
    const gov = g();
    gov.frame(10_000, { mode: 'rest', motionPxPerSecond: 2 });
    expect(gov.delayMs(10_000)).toBeCloseTo(1000 / D.idleFps, 6);
  });

  it('more motion, more frames (an edge, a fidget): never more than stepPx between frames, up to the ceiling', () => {
    const gov = g();
    gov.frame(10_000, { mode: 'edge', motionPxPerSecond: 20 });
    expect(gov.delayMs(10_000)).toBeCloseTo(1000 / 20, 6);
    gov.frame(10_050, { mode: 'fidget', motionPxPerSecond: 500 });
    expect(gov.delayMs(10_050)).toBeCloseTo(1000 / D.measuredMaxFps, 6);
    // Below the ceiling the per-frame step stays within stepPx.
    for (const motion of [1, 5, 13, 21, 29]) {
      gov.frame(20_000, { mode: 'fidget', motionPxPerSecond: motion });
      const fps = 1000 / gov.delayMs(20_000);
      expect(motion / fps).toBeLessThanOrEqual(D.stepPx + 1e-9);
    }
  });

  it('resting (the base loop, a rest loop): never more than restMaxFps, the old check cadence, however it breathes (idle cost round 2)', () => {
    const gov = g();
    expect(D.restMaxFps).toBe(D.idleFps);
    for (const mode of ['base', 'rest']) for (const motion of [2, 15, 40, 200]) {
      gov.frame(30_000, { mode, motionPxPerSecond: motion });
      expect(1000 / gov.delayMs(30_000)).toBeLessThanOrEqual(D.restMaxFps + 1e-9);
    }
    expect(validateGovernor({ restMaxFps: 0 }).join()).toMatch(/restMaxFps/);
    expect(validateGovernor({ restMaxFps: 40 }).join()).toMatch(/restMaxFps/); // above measuredMaxFps
  });

  it('a wake (a command, input, a camera change) draws at full rate for wakeSeconds, then measured again', () => {
    const gov = g();
    gov.frame(10_000, { mode: 'rest', motionPxPerSecond: 2 });
    gov.wake(10_000);
    expect(gov.delayMs(10_100)).toBe(0);
    expect(gov.delayMs(10_000 + D.wakeSeconds * 1000 - 1)).toBe(0);
    expect(gov.delayMs(10_000 + D.wakeSeconds * 1000 + 1)).toBeGreaterThan(0);
  });

  it('dormant draws nothing until woken; waking draws at once', () => {
    const gov = g();
    gov.setDormant(true);
    expect(gov.delayMs(10_000)).toBe(Infinity);
    gov.wake(10_000);
    expect(gov.delayMs(10_000)).toBe(Infinity); // a wake does not undo dormancy (a fullscreen app still has the screen)
    gov.setDormant(false);
    expect(gov.delayMs(10_000)).toBe(0);
  });

  it('an unknown behaviour is drawn at full rate (never under-drawn)', () => {
    const gov = g();
    gov.frame(10_000, { mode: 'something-new', motionPxPerSecond: 0 });
    expect(gov.delayMs(10_000)).toBe(0);
  });
});

describe('the governor as data (behaviour.governor)', () => {
  it('merges a species\' block over the defaults and checks it', () => {
    const spec = resolveGovernor({ idleFps: 10, modes: { fidget: 'full' } });
    expect(spec.idleFps).toBe(10);
    expect(spec.modes.fidget).toBe('full');
    expect(spec.modes.walk).toBe('full');
    expect(resolveGovernor(undefined)).toEqual(GOVERNOR_DEFAULTS);
  });
  it('refuses a bad block', () => {
    expect(validateGovernor({ idleFps: 0 }).join()).toMatch(/idleFps/);
    expect(validateGovernor({ idleFps: 40, measuredMaxFps: 30 }).join()).toMatch(/idleFps/);
    expect(validateGovernor({ modes: { rest: 'sometimes' } }).join()).toMatch(/modes.rest/);
    expect(validateGovernor({ stepPx: -1 }).join()).toMatch(/stepPx/);
  });
});

describe('the governor’s rest: a draw budget, and cherries shed first', () => {
  const spec = resolveGovernor({ budgetFps: 5, budgetWindowSeconds: 10, cherries: ['gaze', 'breath'] });
  /** Idle draws at a steady rate for a while; returns the governor. */
  const drawing = (g: FrameGovernor, fps: number, from: number, seconds: number) => { for (let t = from; t < from + seconds * 1000; t += 1000 / fps) { g.frame(t, { mode: 'base', motionPxPerSecond: 3 }); g.drawn(t); } };
  it('within the budget nothing is shed', () => {
    const g = new FrameGovernor(spec);
    drawing(g, 4, 0, 30);
    expect(g.shed(30_000)).toEqual([]);
  });
  it('over the budget for a whole window: the first cherry goes; still over for another: the next', () => {
    const g = new FrameGovernor(spec);
    drawing(g, 9, 0, 10.5);
    expect(g.shed(10_500)).toEqual(['gaze']);
    drawing(g, 9, 10_500, 10.5);
    expect(g.shed(21_000)).toEqual(['gaze', 'breath']);
  });
  it('a wake (input, a command) gives them all back; so does asleep’s end', () => {
    const g = new FrameGovernor(spec);
    drawing(g, 9, 0, 10.5); g.shed(10_500); // the stage asks every update: one cherry per window over the budget
    drawing(g, 9, 10_500, 10.5);
    expect(g.shed(21_000)).toHaveLength(2);
    g.wake(21_000);
    expect(g.shed(21_001)).toEqual([]);
  });
  it('asleep: every cherry is shed at once (near zero: the clip’s own breath alone)', () => {
    const g = new FrameGovernor(spec);
    g.setAsleep(true);
    expect(g.shed(0)).toEqual(['gaze', 'breath']);
    g.setAsleep(false);
    expect(g.shed(1)).toEqual([]);
  });
  it('full-rate draws (awake, a walk) never count against the budget', () => {
    const g = new FrameGovernor(spec);
    for (let t = 0; t < 21_000; t += 1000 / 60) { g.frame(t, { mode: 'walk', motionPxPerSecond: 200 }); g.drawn(t); }
    expect(g.shed(21_000)).toEqual([]);
  });
  it('the spec checks its budget and cherries', () => {
    expect(validateGovernor({ budgetFps: -1 }).join()).toMatch(/budgetFps/);
    expect(validateGovernor({ cherries: 'gaze' }).join()).toMatch(/cherries/);
  });
});


// The frame cap (contract C1): the user's cap (30 or 60, the app's choice; the engine takes a
// number) clamps every mode, full and awake included. Spacing counts from the last update; a still companion is untouched.
describe('the frame cap', () => {
  const capped = (fps: number) => { const gov = g(); expect(gov.setFrameCap(fps)).toBe(true); return gov; };

  it('a full-rate behaviour waits out the cap since its last frame, then draws at once', () => {
    const gov = capped(30);
    gov.frame(10_000, { mode: 'walk', motionPxPerSecond: 300 });
    expect(gov.delayMs(10_000)).toBe(34); // 33.3 ms, rounded up: never sooner than the cap
    expect(gov.delayMs(10_020)).toBe(14);
    expect(gov.delayMs(10_034)).toBe(0);
    expect(gov.fullRate(10_000)).toBe(true); // still a full-rate behaviour: every capped check draws
  });

  it('awake (a wake) is capped too', () => {
    const gov = capped(60);
    gov.frame(10_000, { mode: 'rest', motionPxPerSecond: 0 });
    gov.wake(10_000);
    expect(gov.fullRate(10_005)).toBe(true);
    expect(gov.delayMs(10_005)).toBe(12);
  });

  it('a measured behaviour keeps its own slower cadence (whole beats of the cap: the even beat); a lower cap clamps it', () => {
    const at30 = capped(30);
    at30.frame(10_000, { mode: 'rest', motionPxPerSecond: 2 });
    expect(at30.delayMs(10_000)).toBe(100); // every third beat of 30: 10 fps, under restMaxFps and the budget
    expect(at30.fullRate(10_000)).toBe(false);
    const at5 = capped(5);
    at5.frame(10_000, { mode: 'rest', motionPxPerSecond: 2 });
    expect(at5.delayMs(10_000)).toBeCloseTo(200, 6);
  });

  it('dormant still draws nothing; the first frame ever is not held back', () => {
    const gov = capped(30);
    expect(gov.delayMs(10_000)).toBe(0); // no frame yet: an unknown behaviour, nothing to space from
    gov.setDormant(true);
    expect(gov.delayMs(10_000)).toBe(Infinity);
  });

  it('Infinity lifts the cap; a cap that is not a positive number is refused and changes nothing', () => {
    const gov = capped(30);
    for (const bad of [0, -5, Number.NaN]) expect(gov.setFrameCap(bad)).toBe(false);
    gov.frame(10_000, { mode: 'walk', motionPxPerSecond: 300 });
    expect(gov.delayMs(10_000)).toBeGreaterThan(0); // 30 still holds
    expect(gov.setFrameCap(Infinity)).toBe(true);
    expect(gov.delayMs(10_000)).toBe(0);
    expect(gov.frameCap).toBe(Infinity);
  });

  it('nextDue keeps the beat: a frame a little late does not push the next one back; one over an interval late starts again', () => {
    expect(nextDue(-Infinity, 1000, 50)).toBe(1020); // the first frame: one interval on
    expect(nextDue(1020, 1023, 50)).toBe(1040); // 3 ms late: still due on the beat
    expect(nextDue(1040, 1100, 50)).toBe(1120); // over an interval late: the next beat after now, no catch-up burst
    expect(nextDue(1040, 1105, 50)).toBe(1120); // ... on the same grid (not 1125: the beat keeps its phase)
    expect(nextDue(1040, 1040 + GRID_RESET_MS + 5, 50)).toBe(1040 + GRID_RESET_MS + 25); // long asleep: a new grid from now
    expect(nextDue(1000, 1000, Infinity)).toBe(-Infinity); // no cap, nothing due
    expect(waitUntil(-Infinity, 5)).toBe(0);
    expect(waitUntil(116.67, 101)).toBe(16); // 15.67, rounded up: a timer truncates, a frame never comes early
    expect(waitUntil(100, 130)).toBe(0);
  });

  it('timers that fire up to 2 ms late still give the cap on average, never more', () => {
    const gov = capped(30);
    let now = 10_000, frames = 0;
    while (now < 20_000) {
      gov.frame(now, { mode: 'walk', motionPxPerSecond: 300 });
      frames++;
      now += gov.delayMs(now) + (frames % 3); // the timer's lateness: 0, 1 or 2 ms
    }
    expect(frames).toBeGreaterThanOrEqual(299);
    expect(frames).toBeLessThanOrEqual(301);
  });
});

// The even beat (H-F9: irregular idle holds of 67–233 ms; C-F10): under a cap, a measured behaviour checks on whole
// beats of the cap, the same number every time (resting: as many as keep it under restMaxFps and the budget; a fidget
// or an edge: every beat), and any change at all is drawn there (`drawThresholdPx`), so a pose that changes is drawn on
// an even cadence and a still one draws nothing. Uncapped, the motion-led cadence is as before.
describe('the even beat under a cap', () => {
  const capped = (fps: number) => { const gov = g(); gov.setFrameCap(fps); return gov; };
  /** The governor's checks over `ms`, the timer firing 0–2 ms late, the motion wandering; returns their times. */
  const checks = (gov: FrameGovernor, mode: string, ms: number) => {
    const at: number[] = [];
    let now = 10_000;
    while (now < 10_000 + ms) {
      gov.frame(now, { mode, motionPxPerSecond: 2 + (at.length % 7) * 4 });
      at.push(now);
      now += gov.delayMs(now) + (at.length % 3);
    }
    return at;
  };
  /**
   * Every check after the first lands on the grid of `spacingMs` from the second check (within the timer's lateness and
   * the round-up, under 4 ms), one grid point after the last: an even cadence, whatever the timers did.
   */
  const even = (at: number[], spacingMs: number) => {
    const g0 = at[1]!;
    at.slice(2).forEach((t, i) => {
      const k = Math.round((t - g0) / spacingMs);
      expect(k).toBe(i + 1); // the next grid point: none skipped
      const late = t - (g0 + k * spacingMs);
      expect(late).toBeGreaterThan(-4); expect(late).toBeLessThan(4);
    });
    expect(at.length).toBeGreaterThan(10);
  };

  it('resting at a 30 cap: every third beat (10 fps), on the beat\'s grid', () => even(checks(capped(30), 'base', 3000), 100));
  it('a fidget at a 30 cap: every beat (30 fps)', () => even(checks(capped(30), 'fidget', 2000), 100 / 3));
  it('at a 60 cap: resting every sixth beat (10 fps), a fidget every second (30 fps)', () => {
    even(checks(capped(60), 'rest', 3000), 100);
    even(checks(capped(60), 'edge', 2000), 100 / 3);
  });

  it('the draw threshold: any change under a cap (a breath is drawn on the beat); a whole step uncapped (as before)', () => {
    expect(g().drawThresholdPx).toBe(D.stepPx);
    expect(capped(30).drawThresholdPx).toBe(MOVED_PX);
    expect(MOVED_PX).toBeGreaterThan(0); // a still companion (nothing moved at all) still draws nothing
    expect(MOVED_PX).toBeLessThan(D.stepPx);
  });

  it('uncapped: the motion-led cadence, unchanged', () => {
    const gov = g();
    gov.frame(10_000, { mode: 'edge', motionPxPerSecond: 20 });
    expect(gov.delayMs(10_000)).toBeCloseTo(50, 6);
  });

  it('the beat never draws over the budget: exactly the budget for a whole window sheds nothing (one frame of slack)', () => {
    const spec = resolveGovernor({ budgetFps: 5, budgetWindowSeconds: 10, cherries: ['gaze', 'breath'] });
    const gov = new FrameGovernor(spec);
    for (let t = 0; t <= 10_400; t += 200) { gov.frame(t, { mode: 'base', motionPxPerSecond: 3 }); gov.drawn(t); }
    expect(gov.shed(10_400)).toEqual([]); // 51 draws in the window's closed 10 s: the budget's 50, one frame of slack
  });
});

// Waking ahead (C-F9, C-F10, L-F2: the first frames of a pivot landed 2–3 output frames apart, because the wake followed
// the motion). The stage hands the governor the director's `msUntilNextBehaviour()` (contract C4) every update: inside
// WAKE_AHEAD.leadMs it is at full (capped) rate, and stays there WAKE_AHEAD.holdMs past the transition's start; further
// off, a measured wait never sleeps past the lead. A lead is not a wake: the budget and the shed cherries are untouched.
describe('waking ahead of a scheduled transition (contract C4)', () => {
  const slow = () => new FrameGovernor(resolveGovernor({ idleFps: 1, restMaxFps: 1, measuredMaxFps: 30 }));

  it('inside the lead: full rate now, until the hold after the transition has passed', () => {
    const gov = g();
    gov.frame(10_000, { mode: 'rest', motionPxPerSecond: 2 });
    expect(gov.fullRate(10_000)).toBe(false);
    gov.ahead(10_000, WAKE_AHEAD.leadMs - 10);
    const starts = 10_000 + WAKE_AHEAD.leadMs - 10;
    expect(gov.fullRate(10_000)).toBe(true);
    expect(gov.delayMs(10_000)).toBe(0);
    expect(gov.fullRate(starts + WAKE_AHEAD.holdMs - 1)).toBe(true);
    expect(gov.fullRate(starts + WAKE_AHEAD.holdMs + 1)).toBe(false);
  });

  it('beyond the lead: a measured wait ends where the lead starts (it is checked in time), and is not full rate yet', () => {
    const gov = slow();
    gov.frame(10_000, { mode: 'rest', motionPxPerSecond: 0 });
    expect(gov.delayMs(10_000)).toBeCloseTo(1000, 6); // 1 fps alone
    gov.ahead(10_000, 600);
    expect(gov.fullRate(10_000)).toBe(false);
    expect(gov.delayMs(10_000)).toBeLessThanOrEqual(600 - WAKE_AHEAD.leadMs);
    gov.ahead(10_000 + 600 - WAKE_AHEAD.leadMs, WAKE_AHEAD.leadMs); // the check at the lead: now inside it
    expect(gov.fullRate(10_000 + 600 - WAKE_AHEAD.leadMs)).toBe(true);
  });

  it('under a cap: the lead\'s full rate is capped (every beat)', () => {
    const gov = g(); gov.setFrameCap(30);
    gov.frame(10_000, { mode: 'base', motionPxPerSecond: 2 });
    gov.ahead(10_000, 100);
    expect(gov.fullRate(10_000)).toBe(true);
    expect(gov.delayMs(10_000)).toBe(34);
  });

  it('null (nothing scheduled) or a lead dropped: nothing held ahead; dormant still draws nothing', () => {
    const gov = slow();
    gov.frame(10_000, { mode: 'rest', motionPxPerSecond: 0 });
    gov.ahead(10_000, null);
    expect(gov.delayMs(10_000)).toBeCloseTo(1000, 6);
    gov.ahead(10_000, 600);
    gov.ahead(10_010, null); // the director changed its mind: no lead left
    expect(gov.delayMs(10_010)).toBeCloseTo(1000, 6);
    gov.setDormant(true);
    gov.ahead(10_020, 10);
    expect(gov.delayMs(10_020)).toBe(Infinity);
  });

  it('a lead is not a wake: the cherries shed by the budget stay shed, and its draws do not count against it', () => {
    const spec = resolveGovernor({ budgetFps: 5, budgetWindowSeconds: 10, cherries: ['gaze', 'breath'] });
    const gov = new FrameGovernor(spec);
    for (let t = 0; t < 10_500; t += 1000 / 9) { gov.frame(t, { mode: 'base', motionPxPerSecond: 3 }); gov.drawn(t); }
    expect(gov.shed(10_500)).toEqual(['gaze']);
    gov.ahead(10_500, 100);
    expect(gov.shed(10_501)).toEqual(['gaze']);
  });

  it('a hold (a gaze move): full rate for a while, without the wake\'s give-back', () => {
    const gov = slow();
    gov.frame(10_000, { mode: 'rest', motionPxPerSecond: 0 });
    gov.hold(10_000, 400);
    expect(gov.fullRate(10_399)).toBe(true);
    expect(gov.fullRate(10_401)).toBe(false);
  });
});
