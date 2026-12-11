import { describe, it, expect } from 'vitest';
import { stepTowardAngle, isEmotionExpression } from './attention.ts';

describe('stepTowardAngle', () => {
  it('moves toward the target by maxDelta when far', () => {
    expect(stepTowardAngle(0, 1, 0.1)).toBeCloseTo(0.1, 6);
  });

  it('snaps to the target once within maxDelta', () => {
    expect(stepTowardAngle(0.95, 1, 0.1)).toBe(1);
    expect(stepTowardAngle(0, 1, 2)).toBe(1);
  });

  it('takes the SHORTEST arc across the ±π wrap (does not spin the long way)', () => {
    // from ~+π to ~-π the short way is +, through the wrap (≈+0.28 rad), not -6 rad
    const next = stepTowardAngle(3.0, -3.0, 0.1);
    expect(next).toBeCloseTo(3.1, 6); // moved the short way (increasing), not back toward 0
  });

  it('handles the negative direction', () => {
    expect(stepTowardAngle(1, 0, 0.25)).toBeCloseTo(0.75, 6);
  });
});

describe('isEmotionExpression', () => {
  it('treats emotional faces + the FLAG-H ladder as blink-suppressing', () => {
    for (const n of ['happy', 'angry', 'sad', 'surprised', 'relaxed', 'joy_smile', 'mad_glare', 'sad_cry', 'surprise_shock']) {
      expect(isEmotionExpression(n)).toBe(true);
    }
  });

  it('never suppresses on visemes, blink shapes, look morphs, or neutral', () => {
    for (const n of ['aa', 'ih', 'ou', 'ee', 'oh', 'blink', 'Blink', 'blink_left', 'blinkRight', 'look_up', 'lookLeft', 'neutral']) {
      expect(isEmotionExpression(n)).toBe(false);
    }
  });
});
