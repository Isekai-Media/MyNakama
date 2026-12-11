import { describe, it, expect } from 'vitest';
import { LatencyTracker } from './latencyTracker.js';

describe('LatencyTracker — round-trip latency stats', () => {
  it('returns null until there are samples', () => {
    expect(new LatencyTracker().stats('x')).toBeNull();
  });

  it('computes count/mean/percentiles', () => {
    const t = new LatencyTracker();
    for (let i = 1; i <= 100; i++) t.record('event_to_reaction', i); // 1..100 ms
    const s = t.stats('event_to_reaction')!;
    expect(s.count).toBe(100);
    expect(s.mean).toBeCloseTo(50.5, 1);
    expect(s.p50).toBeGreaterThanOrEqual(50);
    expect(s.p50).toBeLessThanOrEqual(51);
    expect(s.p99).toBeGreaterThanOrEqual(99);
    expect(s.max).toBe(100);
  });

  it('keeps only the most recent `cap` samples (bounded ring)', () => {
    const t = new LatencyTracker(10);
    for (let i = 1; i <= 50; i++) t.record('m', i); // last 10 = 41..50
    const s = t.stats('m')!;
    expect(s.count).toBe(10);
    expect(s.max).toBe(50);
    expect(s.p50).toBeGreaterThanOrEqual(41); // only recent samples remain
  });

  it('since() records now - startedAt; negatives/NaN are ignored', () => {
    const t = new LatencyTracker();
    t.since('m', 1000, 1120); // 120 ms
    t.record('m', -5); // ignored
    t.record('m', NaN); // ignored
    expect(t.stats('m')!.count).toBe(1);
    expect(t.stats('m')!.p50).toBe(120);
  });

  it('all() aggregates every metric; reset clears', () => {
    const t = new LatencyTracker();
    t.record('a', 10);
    t.record('b', 20);
    expect(Object.keys(t.all()).sort()).toEqual(['a', 'b']);
    t.reset('a');
    expect(t.stats('a')).toBeNull();
    t.reset();
    expect(Object.keys(t.all())).toHaveLength(0);
  });
});
