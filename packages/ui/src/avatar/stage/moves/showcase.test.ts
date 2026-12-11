// The Showcase: every clip the companion holds, back to back through the machine (edges where the
// posture needs them), until it is turned off; a readout about once a second (drawn fps, behaviours a minute, the
// engine's own work in ms a second). Stage-local: a second stage (the live overlay) moves exactly as an untouched one.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ShowcaseMeter, type ShowcaseReadout } from './showcase.ts';

afterEach(() => vi.restoreAllMocks());

describe('ShowcaseMeter (pure)', () => {
  it('reads out once a second: drawn fps, behaviours a minute and work ms a second over that second', () => {
    const m = new ShowcaseMeter();
    const outs: ShowcaseReadout[] = [];
    for (let i = 0; i < 90; i++) {
      m.update(1 / 30);
      if (i % 2 === 0) m.drawn();
      m.work(0.5);
      if (i % 15 === 0) m.behaviour();
      const r = m.take(); if (r) outs.push(r);
    }
    expect(outs).toHaveLength(3);
    expect(outs[0]).toEqual({ running: true, fps: 15, behavioursPerMinute: 120, workMsPerSecond: 15 });
  });

  it('behaviours a minute look back a whole minute once it has run that long', () => {
    const m = new ShowcaseMeter();
    let last: ShowcaseReadout | null = null;
    for (let s = 0; s < 120; s++) { for (let f = 0; f < 30; f++) { m.update(1 / 30); const r = m.take(); if (r) last = r; } if (s % 6 === 0) m.behaviour(); }
    expect(last!.behavioursPerMinute).toBe(10);
  });
});
