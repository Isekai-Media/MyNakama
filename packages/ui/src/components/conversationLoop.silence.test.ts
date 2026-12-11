/**
 * The end-of-speech silence on synthetic frames (the test round of 2026-11-22, ruling 4: 3000 → 1500 ms; "check it
 * doesn't cut the streamer off mid-sentence on a natural pause").
 *
 * The real capture segmenter (`avatar/speechSegmenter.ts`: 8 ms frames of 128 samples at 16 kHz, a frame is voiced at
 * RMS ≥ 0.012, a segment is sealed after 9,600 quiet samples = 600 ms, a live chunk goes out every 9,600 samples with
 * 2,560 samples of pre-roll) and the real conversation loop (the silence timer starts on each final and a partial
 * clears it). Only recognition is a stand-in: it "hears" the words a chunk carries, a fixed decode time later.
 *
 * So a pause cuts the sentence when the seal (600 ms) plus the silence beats the first chunk of the resumed speech
 * (440 ms of new audio): pause > 600 + silence − 440. At 1500 ms that is about 1.66 s; at the old 3000 ms, 3.16 s.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { vi } from 'vitest';
import { ConversationLoop, DEFAULT_SILENCE_MS } from './conversationLoop.ts';
import { SpeechSegmenter } from '../avatar/speech/speechSegmenter.ts';
import type { SttCallbacks, SttProvider } from '../avatar/speech/stt.ts';

const FRAME = 128; // samples per capture frame
const FRAME_MS = 8; // 128 samples at 16 kHz
const DECODE_MS = 150; // recognition's own time per chunk, the same for every chunk
/** Two clauses of one sentence, told apart by their level (both well above the 0.012 voiced threshold). */
const LEVEL = { alpha: 0.1, bravo: 0.2 } as const;

class SyntheticStt implements SttProvider {
  readonly id = 'synthetic';
  private cb: SttCallbacks = {};
  private seg: SpeechSegmenter | null = null;
  private heard = new Set<string>();
  private generation = 0;
  isAvailable(): boolean { return true; }
  start(cb: SttCallbacks = {}): void {
    this.cb = cb; this.heard = new Set();
    const generation = ++this.generation;
    this.seg = new SpeechSegmenter((pcm, final) => {
      for (const [word, level] of Object.entries(LEVEL)) if (pcm.some((v) => Math.abs(v - level) < 1e-6)) this.heard.add(word);
      const text = [...this.heard].join(' ');
      if (final) this.heard = new Set();
      setTimeout(() => {
        if (generation !== this.generation) return;
        if (final) this.cb.onFinal?.(text); else this.cb.onPartial?.(text);
      }, DECODE_MS);
    });
  }
  feed(frame: Float32Array): void { this.seg?.feed(frame); }
  stop(): void { this.seg?.finish(); }
  dispose(): void { this.generation++; this.seg = null; }
}

/** Speak `alpha` for 1 s, pause, speak `bravo` for 1 s, then stay quiet: what each sent turn held. */
async function sentence(pauseMs: number, silenceMs: number): Promise<string[]> {
  const stt = new SyntheticStt();
  const sent: string[] = [];
  const loop = new ConversationLoop({
    stt, warm: () => {}, onChange: () => {}, silenceMs: async () => silenceMs,
    converse: async (text) => { sent.push(text); return { ok: true, reply: 'ok' }; },
    speaking: async () => ({ speaking: false, queued: 0 }),
  });
  loop.start();
  await vi.advanceTimersByTimeAsync(0);
  const play = async (ms: number, level: number) => {
    for (let t = 0; t < ms; t += FRAME_MS) { stt.feed(new Float32Array(FRAME).fill(level)); await vi.advanceTimersByTimeAsync(FRAME_MS); }
  };
  await play(1000, LEVEL.alpha);
  await play(pauseMs, 0);
  await play(1000, LEVEL.bravo);
  await play(silenceMs + 2000, 0);
  loop.dispose();
  return sent;
}

describe('the end-of-speech silence on synthetic frames', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('the default is 1500 ms (was 3000)', () => {
    expect(DEFAULT_SILENCE_MS).toBe(1500);
  });

  it('a mid-sentence pause shorter than the setting does not end the turn: one turn holds both clauses', async () => {
    for (const pause of [400, 800, 1200, 1490]) expect(await sentence(pause, 1500), `pause ${pause} ms`).toEqual(['alpha bravo']);
  });

  it('a pause well past the setting ends the turn: the first clause goes alone', async () => {
    const sent = await sentence(2400, 1500);
    expect(sent[0]).toBe('alpha');
  });

  it('the shortest pause that cuts is about 600 + silence − 440 ms: 1.66 s at 1500, 3.16 s at 3000', async () => {
    const shortest = async (silenceMs: number) => {
      for (let pause = silenceMs - 200; pause <= silenceMs + 1000; pause += 40) {
        if ((await sentence(pause, silenceMs))[0] === 'alpha') return pause;
      }
      return Infinity;
    };
    const now = await shortest(1500), before = await shortest(3000);
    if (process.env.MEASURE) console.log(`MEASURE shortest cutting pause: ${now} ms at 1500, ${before} ms at 3000`);
    expect(now).toBeGreaterThan(1500);
    expect(now).toBeGreaterThanOrEqual(1600);
    expect(now).toBeLessThanOrEqual(1720);
    expect(before).toBeGreaterThanOrEqual(3100);
    expect(before).toBeLessThanOrEqual(3220);
  });
});
