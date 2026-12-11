// The body keeps time with the voice (slice A, the window's side): a reply's move may take one play of its clip as its
// minimum (never 3 s); it keys on its reply's own line (a filler is not its voice); once the voice reports its planned
// end (`endsAt`) the window ends there, and before each repeat it picks the variation that still ends within a beat of
// it. Without an `endsAt`, the pause rule of finding 3 stands. Pure: the clock is the test's.
import { describe, expect, it } from 'vitest';
import { BEAT_S, MOVE_WINDOW_MIN_S, MoveWindow, SPEECH_PAUSE_S, cutUnderWay, wordAt, type WindowVariant } from './moveWindow.ts';

const DT = 1 / 60;
/** A window on a test clock: `now` advances with every step. */
const clocked = (speaking: boolean, opts: { min?: number; sayId?: string } = {}) => {
  let ms = 1_000_000;
  const w = new MoveWindow(speaking, { ...opts, now: () => ms });
  const step = (voice: Parameters<MoveWindow['step']>[1], playing = true) => { ms += DT * 1000; return w.step(DT, voice, playing); };
  return { w, step, now: () => ms };
};
const V: WindowVariant[] = [{ name: 'shake', seconds: 1 }, { name: 'tail_wag', seconds: 1.53 }, { name: 'head_tilt', seconds: 1.67 }];

describe('BEAT_S and the named constants', () => {
  it('one beat is half a second; the old minimum still stands for a window given none', () => {
    expect(BEAT_S).toBe(0.5);
    expect(MOVE_WINDOW_MIN_S).toBe(3);
  });
});

describe('min: one play of the clip', () => {
  it('no speech, min 1: the window is 1 s, not 3', () => {
    const { step } = clocked(false, { min: 1 });
    let t = 0;
    while (t < 10 && step(false)) t += DT;
    expect(t).toBeCloseTo(1, 1);
  });
  it('a bad min falls back to the old minimum', () => {
    for (const min of [NaN, -1]) {
      const { step } = clocked(false, { min });
      let t = 0;
      while (t < 10 && step(false)) t += DT;
      expect(t).toBeCloseTo(MOVE_WINDOW_MIN_S, 1);
    }
  });
});

describe('endsAt: the voice\'s planned end closes the window', () => {
  it('the window closes at endsAt, not a pause later', () => {
    const { step, now } = clocked(true, { min: 1 });
    const endsAt = now() + 4000;
    let t = 0;
    while (t < 10 && step({ speaking: now() < endsAt, endsAt })) t += DT;
    expect(Math.abs(t - 4)).toBeLessThanOrEqual(DT * 2);
  });
  it('the minimum still holds when the voice ends first (a 0.4 s line, a 1 s clip)', () => {
    const { step, now } = clocked(true, { min: 1 });
    const endsAt = now() + 400;
    let t = 0;
    while (t < 10 && step({ speaking: now() < endsAt, endsAt })) t += DT;
    expect(t).toBeCloseTo(1, 1);
  });
  it('a line cut off well before its planned end (a cancel) ends by the pause rule', () => {
    const { step, now } = clocked(true, { min: 1 });
    const start = now(), endsAt = start + 8000;
    let t = 0;
    while (t < 20 && step({ speaking: now() < start + 2000, endsAt })) t += DT;
    expect(t).toBeGreaterThanOrEqual(2);
    expect(t).toBeLessThan(2 + SPEECH_PAUSE_S + 0.05);
  });
  it('left reads the seconds still to play', () => {
    const { w, step, now } = clocked(true);
    expect(w.left).toBeNull();
    const endsAt = now() + 2000;
    step({ speaking: true, endsAt }); // the step advanced the clock one frame
    expect(w.left!).toBeCloseTo((endsAt - now()) / 1000, 6);
    expect(w.left!).toBeCloseTo(2 - DT, 6);
  });
});

describe('sayId: the window keys on its reply\'s own line', () => {
  it('a filler under another say does not hold the window, nor give it an end', () => {
    const { w, step, now } = clocked(false, { min: 1, sayId: 'reply' });
    let t = 0;
    while (t < 10 && step({ speaking: true, sayId: 'filler', endsAt: now() + 5000 })) t += DT;
    expect(t).toBeCloseTo(1, 1); // only its minimum: the filler was not its voice
    expect(w.left).toBeNull();
  });
  it('its own line holds it; a voice with no sayId counts (a local line)', () => {
    const own = clocked(false, { min: 1, sayId: 'reply' });
    let t = 0;
    while (t < 10 && own.step({ speaking: t < 3, sayId: 'reply' })) t += DT;
    expect(t).toBeGreaterThanOrEqual(3);
    const any = clocked(false, { min: 1, sayId: 'reply' });
    t = 0;
    while (t < 10 && any.step({ speaking: t < 3 })) t += DT;
    expect(t).toBeGreaterThanOrEqual(3);
  });
});

describe('next: the variation that fits', () => {
  it('without an end: the variations in turn, round and round', () => {
    const { w } = clocked(true);
    expect([1, 2, 3, 4].map(() => w.next(V))).toEqual(['shake', 'tail_wag', 'head_tilt', 'shake']);
  });
  it('with an end: the next in turn while it fits; else the longest that ends by endsAt + BEAT_S; none: null and closed', () => {
    const { w, step, now } = clocked(true);
    step({ speaking: true, endsAt: now() + 5000 });
    expect(w.next(V)).toBe('shake'); // 5 s left: in turn
    step({ speaking: true, endsAt: now() + 1300 }); // 1.3 s left: room 1.8 s, tail_wag (1.53) is next and fits
    expect(w.next(V)).toBe('tail_wag');
    step({ speaking: true, endsAt: now() + 1100 }); // room 1.6: head_tilt (1.67) is next, does not fit; the longest that does is tail_wag
    expect(w.next(V)).toBe('tail_wag');
    step({ speaking: true, endsAt: now() + 300 }); // room 0.8: nothing fits
    expect(w.next(V)).toBeNull();
    expect(step({ speaking: true, endsAt: now() + 300 })).toBe(false); // the window is over
  });
  it('an empty list: null', () => {
    expect(clocked(true).w.next([])).toBeNull();
  });
});

describe('cutUnderWay: the repeat under way at the end', () => {
  it('cut when more than a beat remains, never in the air', () => {
    expect(cutUnderWay(BEAT_S + 0.01, false)).toBe(true);
    expect(cutUnderWay(BEAT_S, false)).toBe(false);
    expect(cutUnderWay(2, true)).toBe(false);
  });
});

describe('wordAt: a word\'s time from its phrase', () => {
  const P = [{ text: 'Hello there.', startedAt: 1000, endedAt: 2200 }, { text: 'Watch this flip now!', startedAt: 2600, endedAt: 4600 }];
  it('a word at a phrase start is the phrase start', () => {
    expect(wordAt(P, 0)).toBe(1000);
    expect(wordAt(P, 'Hello there. '.length)).toBe(2600);
  });
  it('inside a phrase: its share of the phrase', () => {
    expect(wordAt(P, 'Hello there. Watch this '.length)).toBeCloseTo(2600 + (11 / 20) * 2000, 6);
  });
  it('a phrase not yet whole: the rate of the whole ones before it; none before: null', () => {
    const open = [P[0]!, { text: 'Watch this flip now!', startedAt: 2600 }];
    expect(wordAt(open, 'Hello there. Watch '.length)).toBeCloseTo(2600 + 6 * (1200 / 12), 6);
    expect(wordAt([{ text: 'Hello there.', startedAt: 1000 }], 6)).toBeNull();
  });
  it('a phrase not started yet, or a bad offset: null', () => {
    expect(wordAt(P.slice(0, 1), 20)).toBeNull();
    expect(wordAt(P, -1)).toBeNull();
    expect(wordAt(P, NaN)).toBeNull();
  });
});

describe('next with end bars (an alert\'s dance)', () => {
  const DANCE: WindowVariant[] = [{ name: 'dance', seconds: 2 }], POP: WindowVariant[] = [{ name: 'pop', seconds: 1 }];
  it('no planned end: the one dance, every time (an end bar is never in turn)', () => {
    const { w } = clocked(true);
    expect([w.next(DANCE, POP), w.next(DANCE, POP), w.next(DANCE, POP)]).toEqual(['dance', 'dance', 'dance']);
  });
  it('the voice ends in 1.2 s: the dance does not fit, the end bar does; then nothing fits and the window is over', () => {
    const { w, step, now } = clocked(true);
    step({ speaking: true, endsAt: now() + 1200 });
    expect(w.next(DANCE, POP)).toBe('pop');
    step({ speaking: true, endsAt: now() + 100 });
    expect(w.next(DANCE, POP)).toBeNull();
  });
  it('the voice ends in 2.3 s: the dance still fits within a beat', () => {
    const { w, step, now } = clocked(true);
    step({ speaking: true, endsAt: now() + 2300 });
    expect(w.next(DANCE, POP)).toBe('dance');
  });
});

describe('fix round 1 (manifest moods): an alert dances on, and a short planned line ends the default minimum', () => {
  const LOOP: WindowVariant[] = [{ name: 'dance', seconds: 3 }];
  it('overrun: nothing fits 2 s of voice, the dance plays on (the window cuts it at the end); a beat or less left, none', () => {
    const { w, step, now } = clocked(true);
    step({ speaking: true, endsAt: now() + 2000 });
    expect(w.next(LOOP, [], true)).toBe('dance');
    expect(w.next(LOOP, [], false)).toBeNull();
    const b = clocked(true);
    b.step({ speaking: true, endsAt: b.now() + 400 });
    expect(b.w.next(LOOP, [], true)).toBeNull();
  });
  it('a heard line that plans its end in 1.4 s closes the window then, not at the 3 s minimum; a given min still stands', () => {
    const a = clocked(true);
    const end = a.now() + 1400;
    let open = 0;
    for (let i = 0; i < 4 * 60 && a.step({ speaking: true, endsAt: end }); i++) open++;
    expect(open / 60).toBeLessThanOrEqual(1.4 + DT);
    const b = clocked(true, { min: 2.5 });
    const end2 = b.now() + 1400;
    let open2 = 0;
    for (let i = 0; i < 4 * 60 && b.step({ speaking: true, endsAt: end2 }); i++) open2++;
    expect(open2 / 60).toBeGreaterThanOrEqual(2.5 - DT);
  });
});
