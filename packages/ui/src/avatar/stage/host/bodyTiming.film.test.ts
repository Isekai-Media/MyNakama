// The body keeps time with the voice: the scripted film of slice A (the card's § 4). The fox's V2Engine, a fixture
// manifest whose `shake` carries variants and whose cycle has thinking clips, and a scripted voice timeline fed each
// frame (the audio's start, its phrase gaps, the planned end reported once the last chunk is scheduled, the phrase
// reports). The keeper below does what V2Commands does once fable's F1/F2/F4 land (it is not shipped code): the move
// waits for its line's first sound (or its word's time), its window takes one play of the clip as its minimum, and each
// repeat is the window's pick. Each frame logs the clip; the bars are read from that log. TIMING_FILM=1 prints the numbers.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { V2Engine } from '../../companion/v2/engine.ts';
import { foxClips, foxSkeleton, FOX_DIR } from '../../companion/v2/testkit.ts';
import { readManifest } from '../../companion/package/manifestV2.ts';
import { seededRandom } from '../../companion/machine.ts';
import { BEAT_S, MoveWindow, cutUnderWay, wordAt, type PhraseTiming, type WindowVariant, type WindowVoice } from '../moves/moveWindow.ts';
import { THINK_OUT_S } from '../../companion/v2/think.ts';

const FPS = 60, DT = 1 / FPS, T0 = 1_762_200_000_000;
const SHAKE_VARIANTS = ['shake', 'play_bow', 'tail_wag', 'head_tilt'];
const say = 'reply-1';

/** The fixture: the fox's own manifest with variants on `shake` and thinking clips, read through the v2 reader. */
const fixture = async () => {
  const raw = JSON.parse(readFileSync(new URL('companion.json', FOX_DIR), 'utf8'));
  raw.clips.find((c: { name: string }) => c.name === 'shake').variants = SHAKE_VARIANTS;
  raw.cycle.think = ['head_tilt', 'look'];
  const r = readManifest(raw);
  if (!r.value) throw new Error(r.reasons.join('; '));
  const { clips } = await foxClips();
  const e = new V2Engine(r.value, clips, await foxSkeleton(), { random: seededRandom(9) });
  e.hold(true); // standing on its base; its life waits (the film is the voice's, not the tour's)
  return e;
};

/** A scripted line: audio from `start` for `phrases` (seconds each) with `gap` silence between; the end reported at `endKnownAt`. */
interface Line { start: number; phrases: { text: string; s: number }[]; gap: number; endKnownAt: number }
const lineEnd = (l: Line) => l.start + l.phrases.reduce((a, p) => a + p.s, 0) + l.gap * (l.phrases.length - 1);
/** The voice at film time t, and the phrase reports heard by then (each at its audio start, whole: Pocket's lead flush). */
const voiceAt = (l: Line, t: number): { v: WindowVoice; phrases: PhraseTiming[] } => {
  const phrases: PhraseTiming[] = [];
  let at = l.start, speaking = false;
  for (const p of l.phrases) {
    if (t >= at) phrases.push({ text: p.text, startedAt: T0 + at * 1000, endedAt: T0 + (at + p.s) * 1000 });
    if (t >= at && t < at + p.s) speaking = true;
    at += p.s + l.gap;
  }
  const v: WindowVoice = { speaking, sayId: say };
  if (t >= l.endKnownAt && t < lineEnd(l)) v.endsAt = T0 + lineEnd(l) * 1000;
  return { v, phrases };
};

/** What V2Commands does once F1/F2/F4 land: the move held for its line (or word), then kept up by its window. */
class Keeper {
  private pending: { name: string; at?: number } | null = null;
  private win: MoveWindow | null = null;
  private variants: WindowVariant[] = [];
  private playing = false;
  startedAt = -1;
  /** `legacy`: today's window (finding 3: a 3 s minimum, the pause rule, no planned end, the clip itself repeated), for the contrast. */
  constructor(private readonly e: V2Engine, private readonly now: () => number, private readonly legacy = false) {}
  ask(name: string, at?: number): void { this.pending = { name, ...(at !== undefined ? { at } : {}) }; }
  /** One frame: `t` film seconds; the voice, its phrases. The engine steps first, as the stage steps it before V2Commands. */
  frame(t: number, v: WindowVoice, phrases: PhraseTiming[]): void {
    const e = this.e, p = this.pending;
    if (p) {
      const due = p.at === undefined ? v.speaking : (() => { const w = wordAt(phrases, p.at!); return w !== null && this.now() >= w; })();
      if (due) {
        this.pending = null;
        e.play(p.name);
        this.startedAt = t;
        this.win = this.legacy ? new MoveWindow(true) : new MoveWindow(true, { min: e.clipSeconds(p.name)!, sayId: say, now: this.now });
        this.variants = (this.legacy ? [p.name] : e.variantsOf(p.name)).map((n) => ({ name: n, seconds: e.clipSeconds(n)! }));
        this.playing = false;
      }
    }
    e.update(DT);
    const w = this.win;
    if (!w) return;
    const s = e.state;
    this.playing ||= this.variants.some((x) => x.name === s.clip);
    if (!w.step(DT, this.legacy ? v.speaking : v, this.playing)) {
      const u = e.underWay();
      if (!this.legacy && u && cutUnderWay(u.left, u.airborne)) e.cutToBase();
      this.win = null;
      return;
    }
    if (s.reacting || e.going || s.queue.length > 0 || s.clip !== s.place) return; // still playing a variation
    const next = w.next(this.variants);
    if (next) e.play(next); else this.win = null; // nothing ends with the voice: it settles to base
  }
}

/** Runs a film: each frame, the voice and the keeper; returns the clip per frame and the thinking weight per frame. */
const film = async (l: Line, seconds: number, opts: { move?: string; at?: number; askAt?: number; thinkFrom?: number; legacy?: boolean } = {}) => {
  const e = await fixture();
  let t = 0;
  const keeper = new Keeper(e, () => T0 + t * 1000, opts.legacy), clips: string[] = [], weight: number[] = [];
  let thinking = false;
  for (let f = 0; f < seconds * FPS; f++) {
    t = f * DT;
    const { v, phrases } = voiceAt(l, t);
    if (opts.thinkFrom !== undefined && t >= opts.thinkFrom && !thinking && !phrases.length) { thinking = true; e.setThinking(true); }
    if (thinking && v.speaking) { thinking = false; e.setThinking(false); } // the first sound
    if (opts.move && f === Math.round((opts.askAt ?? 0) * FPS)) keeper.ask(opts.move, opts.at);
    keeper.frame(t, v, phrases);
    clips.push(e.state.clip);
    weight.push(e.think.weight);
  }
  return { clips, weight, keeper };
};
const isMove = (c: string) => SHAKE_VARIANTS.includes(c);
const firstMove = (clips: string[]) => clips.findIndex(isMove) * DT;
const lastMove = (clips: string[]) => (clips.findLastIndex(isMove) + 1) * DT; // the end of its last frame
const longestBase = (clips: string[], from: number, to: number) => {
  let best = 0, run = 0;
  for (let f = Math.round(from * FPS); f < Math.round(to * FPS); f++) { run = clips[f] === 'stand' ? run + 1 : 0; best = Math.max(best, run); }
  return best;
};
const print = (label: string, o: Record<string, number | string>) => { if (process.env.TIMING_FILM) console.info(`[timing film] ${label} ${JSON.stringify(o)}`); };
const r3 = (x: number) => Math.round(x * 1000) / 1000;

describe('the body keeps time with the voice: the film (slice A)', () => {
  it('a short reply (1.2 s of audio): the move starts on the first sound, ends within a beat of the audio, no 3 s tail', async () => {
    const l: Line = { start: 1, phrases: [{ text: 'Sure thing!', s: 1.2 }], gap: 0, endKnownAt: 1 };
    const { clips } = await film(l, 6, { move: 'shake', askAt: 0.5 });
    const start = firstMove(clips), end = lastMove(clips), audioEnd = lineEnd(l);
    print('short', { moveStartMinusAudioStart: r3(start - l.start), moveEndMinusAudioEnd: r3(end - audioEnd) });
    expect(start - l.start).toBeGreaterThanOrEqual(0);
    expect(start - l.start).toBeLessThanOrEqual(DT + 1e-9);
    expect(Math.abs(end - audioEnd)).toBeLessThanOrEqual(BEAT_S);
    // After it: its stand, or its idle mix (the shipped fox's `cycle.idles` since package 1.1.0), never the move again.
    const idles = new Set((await foxClips()).man.cycle.idles ?? []);
    expect(clips.slice(Math.round((audioEnd + BEAT_S) * FPS)).every((c) => c === 'stand' || idles.has(c))).toBe(true);
    // The contrast: the same reply on today's window misses the bar by its 3 s minimum.
    const old = await film(l, 6, { move: 'shake', askAt: 0.5, legacy: true });
    print('short, the old window', { moveEndMinusAudioEnd: r3(lastMove(old.clips) - audioEnd) });
    expect(lastMove(old.clips) - audioEnd).toBeGreaterThan(BEAT_S);
  });

  it('a long reply (14 s of audio, 0.4 s phrase gaps): it rotates through variants, never sits in base mid-sentence, ends within a beat', async () => {
    const texts = ['So here is the thing about that.', 'It took me a while to get it.', 'But now it makes sense to me.', 'And I think you will like it too.', 'Let me show you how it goes.', 'There, that is the whole of it!'];
    const each = (14 - 0.4 * (texts.length - 1)) / texts.length;
    const l: Line = { start: 1, phrases: texts.map((text) => ({ text, s: each })), gap: 0.4, endKnownAt: 4 };
    const { clips } = await film(l, 20, { move: 'shake', askAt: 0.2 });
    const start = firstMove(clips), end = lastMove(clips), audioEnd = lineEnd(l);
    const seen = new Set(clips.filter(isMove));
    const base = longestBase(clips, start, end);
    print('long', { audioSeconds: r3(audioEnd - l.start), moveStartMinusAudioStart: r3(start - l.start), moveEndMinusAudioEnd: r3(end - audioEnd), variantsSeen: [...seen].join(','), longestBaseFramesInside: base });
    expect(r3(audioEnd - l.start)).toBe(14);
    expect(start - l.start).toBeLessThanOrEqual(DT + 1e-9);
    expect(seen.size).toBeGreaterThanOrEqual(2);
    expect(base).toBeLessThanOrEqual(2); // the hand-over frames only
    expect(Math.abs(end - audioEnd)).toBeLessThanOrEqual(BEAT_S);
  });

  it('word-tied: an action on a phrase\'s first word, and one 60% into a phrase, each starts within a frame of its word\'s time', async () => {
    const l: Line = { start: 1, phrases: [{ text: 'Okay, okay, I hear you.', s: 1.5 }, { text: 'Watch me do a little shake right now!', s: 2.5 }], gap: 0.3, endKnownAt: 1 };
    const line = l.phrases.map((p) => p.text).join(' ');
    const p2 = l.phrases[0]!.text.length + 1, len2 = l.phrases[1]!.text.length;
    const cases = [
      { label: 'word-tied, phrase start', at: p2, predicted: l.start + 1.5 + 0.3 },
      { label: 'word-tied, 60% in', at: p2 + Math.round(0.6 * len2), predicted: l.start + 1.5 + 0.3 + (Math.round(0.6 * len2) / len2) * 2.5 },
    ];
    for (const c of cases) {
      const { clips } = await film(l, 8, { move: 'shake', askAt: 0.2, at: c.at });
      const start = firstMove(clips);
      print(c.label, { word: line.slice(c.at, c.at + 12), actionStartMinusPredicted: r3(start - c.predicted) });
      expect(start - c.predicted).toBeGreaterThanOrEqual(-1e-9);
      expect(start - c.predicted).toBeLessThanOrEqual(DT + 1e-9);
      expect(Math.abs(lastMove(clips) - lineEnd(l))).toBeLessThanOrEqual(BEAT_S);
    }
  });

  it('thinking: a 2 s turn shows the beat at full, gone (under 0.1) within THINK_OUT_S of the first sound; a 0.3 s turn never shows it', async () => {
    const slow: Line = { start: 2, phrases: [{ text: 'Hmm, good question.', s: 1.5 }], gap: 0, endKnownAt: 2 };
    const a = await film(slow, 4, { thinkFrom: 0 });
    const sound = Math.round(slow.start * FPS), out = a.weight.findIndex((w, f) => f >= sound && w < 0.1);
    print('thinking, 2 s turn', { peakWeight: Math.max(...a.weight.slice(0, sound)), fallSecondsAfterSound: r3((out - sound) * DT) });
    expect(Math.max(...a.weight.slice(0, sound))).toBe(1);
    expect((out - sound) * DT).toBeLessThanOrEqual(THINK_OUT_S + 1e-9);
    const fast: Line = { start: 0.3, phrases: [{ text: 'Yes!', s: 0.8 }], gap: 0, endKnownAt: 0.3 };
    const b = await film(fast, 2, { thinkFrom: 0 });
    print('thinking, 0.3 s turn', { peakWeight: Math.max(...b.weight) });
    expect(Math.max(...b.weight)).toBe(0);
  });
});
