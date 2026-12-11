/** Nakama's day: a morning hello by the first-meeting name after the night, and a bedtime settle in
 *  quiet hours. Rules and the user's own words; no model, no voice. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Bedtime, InputClock, MORNING_IDLE_MS, MorningHello, ReturnWatcher, WelcomeBack, goodNightLine, greeting, nameFromFirstMeeting, spansNight } from './day.js';
import { ScriptStore, validateScript } from './choreography.js';

const HOUR = 60 * 60 * 1000;
const at = (d: number, h: number, m = 0) => new Date(2026, 9, d, h, m).getTime();

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-day-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
const scriptFiles = async () => (await readdir(join(dir, 'choreography')).catch(() => [] as string[])).sort();
const readScript = async (file: string) => JSON.parse(await readFile(join(dir, 'choreography', file), 'utf8'));

describe('the words the user gave', () => {
  const meeting = '# The first meeting\n\n## 2026-10-15\n\n**Hi. What should I call you?**\n> Mo\n\n**What do you love spending your time on?**\n> tea\n\n## 2026-10-16\n\n**Hi. What should I call you?**\n> Momo\n';
  it('reads the name from the latest meeting', () => {
    expect(nameFromFirstMeeting(meeting)).toBe('Momo');
  });
  it('a spoken-only answer (no words kept), or no meeting, gives no name', () => {
    expect(nameFromFirstMeeting('**Hi. What should I call you?**\n(said out loud; the words were not kept)\n')).toBeNull();
    expect(nameFromFirstMeeting('')).toBeNull();
  });
  it('greets from a small set of templates, by rule (the day), and without a name when there is none', () => {
    const a = greeting('Mo', new Date(2026, 9, 16));
    const b = greeting('Mo', new Date(2026, 9, 17));
    expect(a).toMatch(/Mo/);
    expect(a).not.toBe(b);
    expect(greeting('Mo', new Date(2026, 9, 16))).toBe(a);
    expect(greeting(null, new Date(2026, 9, 16))).toMatch(/^Good morning!|^Morning!|^There you are/);
    expect(greeting(null, new Date(2026, 9, 16))).not.toMatch(/null|undefined/);
  });
});

describe('spansNight', () => {
  it('a stretch of time that includes the small hours is a night', () => {
    expect(spansNight(at(15, 23), at(16, 7))).toBe(true);
    expect(spansNight(at(16, 9), at(16, 16))).toBe(false); // a long afternoon away is not a night
  });
});

describe('MorningHello', () => {
  const setup = (opts: { enabled?: boolean; quiet?: boolean; name?: string | null } = {}) => {
    const say = vi.fn();
    const hello = new MorningHello({
      scripts: new ScriptStore(dir),
      enabled: () => opts.enabled ?? true,
      quiet: () => opts.quiet ?? false,
      readName: async () => (opts.name === undefined ? 'Mo' : opts.name),
      say,
    });
    const watch = new ReturnWatcher(new InputClock(), [hello]);
    return { hello: { sample: async (t: number, idle: number) => (await watch.sample(t, idle)) === 'morning' }, say };
  };

  it('the first input after a night away queues wake then stretch and greets by name, once a day', async () => {
    expect(MORNING_IDLE_MS).toBe(5 * HOUR);
    const { hello, say } = setup();
    await hello.sample(at(15, 23), 0); // last thing at night
    expect(await hello.sample(at(16, 7, 30), 2000)).toBe(true); // first touch in the morning
    expect(say).toHaveBeenCalledWith(expect.stringContaining('Mo'));
    const files = await scriptFiles();
    expect(files).toHaveLength(1);
    const script = await readScript(files[0]!);
    expect(validateScript(script)).toEqual([]);
    expect(script.steps.map((s: { intent: string }) => s.intent)).toEqual(['wake', 'stretch']);
    await hello.sample(at(16, 13), 0);
    expect(await hello.sample(at(16, 19), 1000)).toBe(false); // already greeted today; and no night
  });

  it('a long afternoon away is not a morning', async () => {
    const { hello, say } = setup();
    await hello.sample(at(16, 9), 0);
    expect(await hello.sample(at(16, 16), 1000)).toBe(false);
    expect(say).not.toHaveBeenCalled();
  });

  it('not during quiet hours, and not when switched off', async () => {
    for (const opts of [{ quiet: true }, { enabled: false }]) {
      const { hello, say } = setup(opts);
      await hello.sample(at(15, 23), 0);
      expect(await hello.sample(at(16, 7), 1000)).toBe(false);
      expect(say).not.toHaveBeenCalled();
    }
    expect(await scriptFiles()).toEqual([]);
  });

  it('with no name given, it still says good morning', async () => {
    const { hello, say } = setup({ name: null });
    await hello.sample(at(15, 23), 0);
    await hello.sample(at(16, 7), 0);
    expect(say.mock.calls[0]![0]).not.toMatch(/null/);
  });
});

describe('Bedtime', () => {
  it('quiet hours beginning queue settle then sleep; ending, a gentle wake; nothing in between', async () => {
    let quiet = false;
    const bed = new Bedtime({ scripts: new ScriptStore(dir), enabled: () => true, quiet: () => quiet });
    expect(await bed.tick(at(16, 21, 59))).toBeNull(); // the first look only learns the state
    quiet = true;
    expect(await bed.tick(at(16, 22))).toBe('sleep');
    expect(await bed.tick(at(16, 23))).toBeNull();
    quiet = false;
    expect(await bed.tick(at(17, 8))).toBe('wake');
    const intents = await Promise.all((await scriptFiles()).map(async (f) => (await readScript(f)).steps.map((s: { intent: string }) => s.intent)));
    expect(intents).toContainEqual(['settle', 'sleep']);
    expect(intents).toContainEqual(['wake']);
  });

  it('switched off, it writes nothing', async () => {
    let quiet = false;
    const bed = new Bedtime({ scripts: new ScriptStore(dir), enabled: () => false, quiet: () => quiet });
    await bed.tick(at(16, 21));
    quiet = true;
    expect(await bed.tick(at(16, 22))).toBeNull();
    expect(await scriptFiles()).toEqual([]);
  });
});

describe('the switches and the bubble', () => {
  it('good morning: unset is on at a desk and off on a stream; bedtime: unset is on', async () => {
    const { bedtimeOn, goodMorningOn } = await import('./day.js');
    expect(goodMorningOn(null, 'desktop')).toBe(true);
    expect(goodMorningOn(null, 'streamer')).toBe(false);
    expect(goodMorningOn(true, 'streamer')).toBe(true);
    expect(goodMorningOn(false, 'desktop')).toBe(false);
    expect(bedtimeOn(null)).toBe(true);
    expect(bedtimeOn(false)).toBe(false);
  });
  it('the greeting shows in the thought bubble, then the bubble closes', async () => {
    vi.useFakeTimers();
    try {
      const { GREETING_SHOW_MS, showInBubble } = await import('./day.js');
      const send = vi.fn();
      showInBubble(send, 'Good morning, Mo!');
      expect(send).toHaveBeenCalledWith({ v: 1, cmd: 'think', on: true, text: 'Good morning, Mo!' });
      vi.advanceTimersByTime(GREETING_SHOW_MS);
      expect(send).toHaveBeenLastCalledWith({ v: 1, cmd: 'think', on: false });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('one clock for the returns', () => {
  it('a sample closes an absence only when the user is back, and the clock keeps the last input', () => {
    const clock = new InputClock();
    expect(clock.sample(at(16, 9), 0)).toBeNull(); // the first look only learns
    expect(clock.sample(at(16, 10), 60 * 60 * 1000)).toBeNull(); // still away (the last input was 9:00)
    expect(clock.sample(at(16, 11), 1000)).toEqual({ from: at(16, 9), to: at(16, 11) - 1000 });
    expect(clock.lastInput()).toBe(at(16, 11) - 1000);
  });
});

describe('WelcomeBack', () => {
  const setup = (opts: { enabled?: boolean; quiet?: boolean } = {}) => {
    const welcome = new WelcomeBack({ scripts: new ScriptStore(dir), enabled: () => opts.enabled ?? true, quiet: () => opts.quiet ?? false });
    const hello = new MorningHello({ scripts: new ScriptStore(dir), enabled: () => true, quiet: () => false, readName: async () => 'Mo', say: vi.fn() });
    return new ReturnWatcher(new InputClock(), [hello, welcome]);
  };

  it('back after an hour or two in the day: a short look around, no words', async () => {
    const watch = setup();
    await watch.sample(at(16, 10), 0);
    expect(await watch.sample(at(16, 11, 30), 1000)).toBe('welcome');
    const files = await scriptFiles();
    expect(files).toHaveLength(1);
    const script = await readScript(files[0]!);
    expect(validateScript(script)).toEqual([]);
    expect(script.steps.map((s: { intent: string }) => s.intent)).toEqual(['look_around']);
  });

  it('under an hour, over three, or across the night is not a welcome back', async () => {
    for (const [from, to] of [[at(16, 10), at(16, 10, 40)], [at(16, 10), at(16, 14)]] as const) {
      const watch = setup();
      await watch.sample(from, 0);
      expect(await watch.sample(to, 1000)).toBeNull();
    }
    const night = setup();
    await night.sample(at(15, 23), 0);
    expect(await night.sample(at(16, 7), 1000)).toBe('morning'); // the morning wins, never both
    expect((await scriptFiles()).filter((f) => f.startsWith('welcome'))).toEqual([]);
  });

  it('not in quiet hours, and not when switched off', async () => {
    for (const opts of [{ quiet: true }, { enabled: false }]) {
      const watch = setup(opts);
      await watch.sample(at(16, 10), 0);
      expect(await watch.sample(at(16, 12), 1000)).toBeNull();
    }
    expect(await scriptFiles()).toEqual([]);
  });
});

describe('good night', () => {
  const bedtime = (lastInput: number | null, opts: { name?: string | null; enabled?: boolean } = {}) => {
    let quiet = false;
    const say = vi.fn();
    const bed = new Bedtime({
      scripts: new ScriptStore(dir),
      enabled: () => opts.enabled ?? true,
      quiet: () => quiet,
      lastInput: () => lastInput,
      readName: async () => (opts.name === undefined ? 'Mo' : opts.name),
      say,
    });
    return { bed, say, sleepNow: () => { quiet = true; } };
  };

  it('still at the desk when quiet hours begin: one line by name, then the settle', async () => {
    const { bed, say, sleepNow } = bedtime(at(16, 21, 58));
    await bed.tick(at(16, 21, 59));
    sleepNow();
    expect(await bed.tick(at(16, 22))).toBe('sleep');
    expect(say).toHaveBeenCalledTimes(1);
    expect(say.mock.calls[0]![0]).toMatch(/Mo/);
    expect(say.mock.calls[0]![0]).toMatch(/sleep|night/i);
  });

  it('away from the desk, or switched off: no words', async () => {
    const away = bedtime(at(16, 20));
    await away.bed.tick(at(16, 21, 59));
    away.sleepNow();
    await away.bed.tick(at(16, 22));
    expect(away.say).not.toHaveBeenCalled();
    const off = bedtime(at(16, 21, 58), { enabled: false });
    await off.bed.tick(at(16, 21, 59));
    off.sleepNow();
    await off.bed.tick(at(16, 22));
    expect(off.say).not.toHaveBeenCalled();
  });

  it('the line comes from templates, with or without a name', () => {
    expect(goodNightLine('Mo', new Date(2026, 9, 16))).toMatch(/Mo/);
    expect(goodNightLine(null, new Date(2026, 9, 16))).not.toMatch(/null|undefined|, \./);
    expect(goodNightLine('Mo', new Date(2026, 9, 16))).not.toBe(goodNightLine('Mo', new Date(2026, 9, 17)));
  });
});
