/**
 * V1 speaks without a voice: with no Voice Library the daemon sends each reply quiet (`audioOwner: false`), and the
 * renderer's visual-only say flaps the mouth on text timing with no `endsAt`. A voice-timed move window (the engine's
 * `MoveWindow`, read here, never changed) must then end on that text timing, never wait out its 30 s ceiling.
 *
 * TEXT_* mirror the renderer's `visualOnlySay` (avatar/renderer.ts, engine-owned): a 450 ms "generating" beat, then the
 * flap for min(6000, 600 + 55 ms per character).
 */
import { expect, it } from 'vitest';
import { MOVE_WINDOW_CEILING_S, MOVE_WINDOW_MIN_S, MoveWindow, SPEECH_PAUSE_S } from '../avatar/stage/moves/moveWindow.ts';

const TEXT_BEAT_S = 0.45;
const textFlapS = (chars: number) => Math.min(6000, 600 + chars * 55) / 1000;
const DT = 1 / 60;

/** Seconds until the window closes, fed the quiet say's voice frame by frame (no endsAt: there is no audio clock). */
function closesAfter(chars: number, min?: number): number {
  const flap = textFlapS(chars), w = new MoveWindow(false, min === undefined ? {} : { min });
  for (let t = 0; t < MOVE_WINDOW_CEILING_S + 1; t += DT) {
    const speaking = t >= TEXT_BEAT_S && t < TEXT_BEAT_S + flap;
    if (!w.step(DT, { speaking })) return t;
  }
  return Infinity;
}

it('a short reply: the window ends a pause after the text-timed flap, not on the ceiling', () => {
  const chars = 40, end = TEXT_BEAT_S + textFlapS(chars) + SPEECH_PAUSE_S;
  expect(closesAfter(chars, 1)).toBeCloseTo(end, 1);
  expect(closesAfter(chars, 1)).toBeLessThan(MOVE_WINDOW_CEILING_S);
});

it('a long reply: the flap is capped, so the window still ends within seconds', () => {
  expect(closesAfter(2000, 1)).toBeCloseTo(TEXT_BEAT_S + 6 + SPEECH_PAUSE_S, 1);
});

it('the window\'s own minimum still stands under a shorter text line', () => {
  expect(closesAfter(1)).toBeCloseTo(MOVE_WINDOW_MIN_S, 1);
});
