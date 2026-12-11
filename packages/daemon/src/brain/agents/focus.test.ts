/** Two hours at the desk brings a stretch: rule-based (no model), from the OS idle time only. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BREAK_RESET_MS, FOCUS_THRESHOLD_MS, FocusTracker, NUDGE_REPEAT_MS, StretchNudger, stretchReminderOn } from './focus.js';
import { ScriptStore, validateScript } from './choreography.js';

const MIN = 60_000;
const start = new Date(2026, 9, 16, 9, 0).getTime();

describe('FocusTracker', () => {
  it('counts continuous focus; a break past the threshold resets it', () => {
    expect(FOCUS_THRESHOLD_MS).toBe(2 * 60 * MIN);
    expect(BREAK_RESET_MS).toBe(5 * MIN);
    const t = new FocusTracker();
    for (let m = 0; m <= 60; m++) t.sample(start + m * MIN, 10_000);
    expect(t.focusedMs).toBe(60 * MIN);
    t.sample(start + 61 * MIN, BREAK_RESET_MS + 1000); // stepped away
    expect(t.focusedMs).toBe(0);
  });

  it('a short pause (reading, thinking) does not reset it', () => {
    const t = new FocusTracker();
    t.sample(start, 0);
    t.sample(start + 10 * MIN, 3 * MIN);
    expect(t.focusedMs).toBe(10 * MIN);
  });

  it('a gap in the samples (the app was closed, the PC slept) is not counted as focus', () => {
    const t = new FocusTracker();
    t.sample(start, 0);
    t.sample(start + 90 * MIN, 0);
    expect(t.focusedMs).toBe(0);
  });
});

describe('stretchReminderOn', () => {
  it('follows the setting; unset, it is on for desktop and off on a stream', () => {
    expect(stretchReminderOn(null, 'desktop')).toBe(true);
    expect(stretchReminderOn(null, 'streamer')).toBe(false);
    expect(stretchReminderOn(null, null)).toBe(true);
    expect(stretchReminderOn(true, 'streamer')).toBe(true);
    expect(stretchReminderOn(false, 'desktop')).toBe(false);
  });
});

describe('StretchNudger', () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-stretch-')); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  const run = async (opts: { enabled?: boolean; quiet?: boolean; minutes: number; breakAt?: number }) => {
    const scripts = new ScriptStore(dir);
    const nudger = new StretchNudger({ scripts, enabled: () => opts.enabled ?? true, quiet: () => opts.quiet ?? false });
    let nudges = 0;
    for (let m = 0; m <= opts.minutes; m++) {
      const idle = opts.breakAt !== undefined && m === opts.breakAt ? BREAK_RESET_MS + 1 : 1000;
      if (await nudger.sample(start + m * MIN, idle)) nudges++;
    }
    return { nudges, files: await readdir(join(dir, 'choreography')).catch(() => [] as string[]), scripts };
  };

  it('at two hours it queues a stretch script, then repeats gently, not every minute', async () => {
    const { nudges, files, scripts } = await run({ minutes: 120 + 25 });
    expect(nudges).toBe(1 + Math.floor((25 * MIN) / NUDGE_REPEAT_MS));
    expect(files.length).toBe(nudges);
    const latest = await scripts.latest();
    expect(validateScript(latest)).toEqual([]);
    expect(latest!.steps[0]!.intent).toBe('stretch');
  });

  it('a break resets it: no nudge before another two hours', async () => {
    const { nudges } = await run({ minutes: 150, breakAt: 100 });
    expect(nudges).toBe(0);
  });

  it('quiet hours and the setting turned off suppress it (no script written)', async () => {
    expect((await run({ minutes: 130, quiet: true })).nudges).toBe(0);
    const off = await run({ minutes: 130, enabled: false });
    expect(off.nudges).toBe(0);
    expect(off.files).toEqual([]);
  });
});
