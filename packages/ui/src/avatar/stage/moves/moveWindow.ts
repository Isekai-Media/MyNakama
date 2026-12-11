/**
 * How long a told move lasts (finding 3 of the first companion test, 2026-11-14: "a backflip came and went while the
 * reply was still being spoken"). A one-shot asked in a reply, or played for an alert, runs for a window: at least its
 * minimum, and while the companion's own voice speaks (the VoiceState the stage hands the mouth, never a guessed length)
 * until that speech ends. A pause between phrases shorter than SPEECH_PAUSE_S is the same speech; MOVE_WINDOW_CEILING_S
 * is the safety stop for a voice that never reports its end. Pure: time is the dt it is given (and, for the voice's
 * planned end, the clock it is given).
 *
 * The body keeps time with the voice (slice A): a window may key on its reply's own line (`sayId`: a filler line is not
 * the reply's audio), its minimum may be one play of its clip (`min`), and once the voice reports its planned end
 * (`endsAt`, epoch ms, known when its last chunk is scheduled) the window ends at that end, not on a guess: before each
 * repeat it picks the variation that still ends by `endsAt + BEAT_S` (`next`), and none fitting, it settles. Without an
 * `endsAt` (web speech, the flap, a cancel) the quiet-for-SPEECH_PAUSE_S rule stands.
 */

/** The window with no speech (and the least any window lasts unless it is given its own `min`), seconds. */
export const MOVE_WINDOW_MIN_S = 3;
/** The most a window lasts whatever the voice says, seconds. */
export const MOVE_WINDOW_CEILING_S = 30;
/** A silence this short inside a speech (between two phrases) does not end it, seconds. */
export const SPEECH_PAUSE_S = 0.6;
/** One beat, seconds: a windowed move ends within this of its voice's end (either side). */
export const BEAT_S = 0.5;

/** What the window hears from the voice each frame: the VoiceState's fields it reads. */
export interface WindowVoice {
  speaking: boolean;
  /** The say playing (the daemon's id); absent: any speech counts. */
  sayId?: string;
  /** The speech's planned end, epoch ms, once its last chunk is scheduled; absent until then. */
  endsAt?: number;
}
/** One variation of the move a window may play next: its clip name and its length, seconds. */
export interface WindowVariant { name: string; seconds: number }

interface MoveWindowOptions {
  /** The least the window lasts once its clip plays, seconds (a reply's move: one play of its clip). */
  min?: number;
  /** The reply's own line: speech under another say is not this window's voice. */
  sayId?: string;
  /** The clock `endsAt` is read against, epoch ms (a test's own). */
  now?: () => number;
}

/** The repeat under way when a window ends: cut it to base when more than a beat of it remains, unless it is in the air. */
export function cutUnderWay(remainingS: number, airborne: boolean): boolean {
  return !airborne && remainingS > BEAT_S;
}

export class MoveWindow {
  /** Seconds since the move arrived (the ceiling's), and since its clip first played (the minimum's). */
  private t = 0;
  private played = 0;
  private heard: boolean;
  private quiet = 0;
  private readonly min: number;
  /** The minimum was given (`min`): it stands even past a shorter planned line. The default one yields to the line. */
  private readonly ownMin: boolean;
  private readonly sayId: string | undefined;
  private readonly now: () => number;
  /** The voice's planned end, epoch ms (null: not reported). */
  private endsAt: number | null = null;
  /** The next variation in turn (`next`). */
  private turn = 0;
  /** `next` found nothing that fits: the window is over. */
  private done = false;

  /** `speaking`: the voice is already speaking as the move arrives (a streamed reply's move comes at its end). */
  constructor(speaking: boolean, opts: MoveWindowOptions = {}) {
    this.heard = speaking;
    this.ownMin = opts.min !== undefined && Number.isFinite(opts.min) && opts.min >= 0;
    this.min = this.ownMin ? opts.min! : MOVE_WINDOW_MIN_S;
    this.sayId = opts.sayId;
    this.now = opts.now ?? Date.now;
  }

  /** Seconds of the voice still to play, by its planned end; null until it reports one. */
  get left(): number | null { return this.endsAt === null ? null : (this.endsAt - this.now()) / 1000; }

  /**
   * One frame: true while the window is still open. `voice`: the speech this frame (a bare boolean is any speech).
   * `playing`: the move's clip has started (a one-shot that walks home into the frame first starts its minimum there;
   * the voice heard on the way still counts).
   */
  step(dt: number, voice: boolean | WindowVoice, playing = true): boolean {
    const d = Number.isFinite(dt) && dt > 0 ? dt : 0, v = typeof voice === 'boolean' ? { speaking: voice } : voice;
    const ours = this.sayId === undefined || v.sayId === undefined || v.sayId === this.sayId;
    this.t += d;
    if (playing) this.played += d;
    if (v.speaking && ours) { this.heard = true; this.quiet = 0; } else this.quiet += d;
    if (ours && v.endsAt !== undefined && Number.isFinite(v.endsAt)) this.endsAt = v.endsAt;
    if (this.done || this.t >= MOVE_WINDOW_CEILING_S) return false;
    const left = this.left;
    // The default minimum is for a move with no line to keep time with: a heard line that plans a shorter end ends it
    // (fix round 1, finding 3: a 1.4 s line kept its dance up to 3 s).
    const lined = !this.ownMin && left !== null && this.heard;
    if (!playing || (this.played < this.min && !lined)) return true;
    // The planned end, unless the voice stopped well before it (a cancel keeps no promise): then the pause rule.
    if (left !== null) return left > 0 && (!this.heard || this.quiet < SPEECH_PAUSE_S);
    return this.heard && this.quiet < SPEECH_PAUSE_S;
  }

  /**
   * The variation to play as the one under way hands over (the window still open). Without a planned end: the next in
   * turn. With one: the next in turn when it ends by `endsAt + BEAT_S`, else the longest that does; none fits: null, and
   * the window is over (it settles to base). An empty list: null.
   * `ends` (an alert's dance): bars played only to end on time, never in turn. The in-turn one not fitting, the longest
   * of `variants` and `ends` that does is played instead (a looped dance gives way to its short closing bar).
   * `overrun` (an alert's dance, fix round 1 finding 4): nothing fitting while more than a beat of the voice is left, the
   * one in turn plays on and the window's end cuts it at the voice's end (never settled seconds early). With a beat or
   * less left, nothing fitting is the end as before.
   */
  next(variants: readonly WindowVariant[], ends: readonly WindowVariant[] = [], overrun = false): string | null {
    if (this.done || !variants.length) return null;
    const left = this.left, at = this.turn % variants.length;
    if (left === null) { this.turn = at + 1; return variants[at]!.name; }
    const room = left + BEAT_S, inTurn = variants[at]!;
    if (inTurn.seconds <= room) { this.turn = at + 1; return inTurn.name; }
    const all = [...variants, ...ends];
    let best = -1;
    all.forEach((v, i) => { if (v.seconds <= room && (best < 0 || v.seconds > all[best]!.seconds)) best = i; });
    if (best < 0 && overrun && left > BEAT_S) { this.turn = at + 1; return inTurn.name; }
    if (best < 0) { this.done = true; return null; }
    if (best < variants.length) this.turn = best + 1;
    return all[best]!.name;
  }
}

/** A phrase of the spoken line as the voice reports it (voice.ts `SpokenPhrase`): its text, its audio start, its end once whole. */
export interface PhraseTiming { text: string; startedAt: number; endedAt?: number }

/**
 * When character `offset` of the spoken line is heard, epoch ms (a word-tied action's start). Pocket gives no word
 * timings, so a word's time is its share of its phrase: `startedAt + (offset in phrase / phrase length) x (endedAt -
 * startedAt)`. A phrase not yet whole uses the rate of the whole phrases before it. The line is the phrases' texts
 * joined by one space. Null: its phrase has not started, or its rate is not known yet.
 */
export function wordAt(phrases: readonly PhraseTiming[], offset: number): number | null {
  if (!Number.isFinite(offset) || offset < 0) return null;
  let pos = 0, ms = 0, chars = 0;
  for (const p of phrases) {
    const len = p.text.length, at = offset - pos;
    if (at <= len) {
      if (at <= 0) return p.startedAt;
      if (p.endedAt !== undefined && len > 0) return p.startedAt + (at / len) * (p.endedAt - p.startedAt);
      return chars > 0 ? p.startedAt + at * (ms / chars) : null;
    }
    if (p.endedAt !== undefined) { ms += p.endedAt - p.startedAt; chars += len; }
    pos += len + 1;
  }
  return null;
}
