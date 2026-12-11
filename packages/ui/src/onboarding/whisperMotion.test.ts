import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { WHISPER_KEYFRAMES, WHISPER_MOTION_MS, introPlan, splitWhispers, whisperKeyframesCss } from './whisperMotion.ts';

const BRAND_SVG = readFileSync(fileURLToPath(new URL('../../../../brand/NakamaLogo-small.svg', import.meta.url)), 'utf8');

it('the first time, it plays the short entrance and cannot be skipped', () => {
  expect(introPlan({ reducedMotion: false, seenBefore: false })).toEqual({
    animate: true,
    durationMs: WHISPER_MOTION_MS.entrance + WHISPER_MOTION_MS.hold,
    skippable: false,
  });
});

it('after the first time, it can be skipped', () => {
  expect(introPlan({ reducedMotion: false, seenBefore: true }).skippable).toBe(true);
});

it('reduced motion shows the original logo still', () => {
  const plan = introPlan({ reducedMotion: true, seenBefore: false });
  expect(plan.animate).toBe(false);
  expect(plan.skippable).toBe(true);
});

it('is about three seconds: both drift in, the small one leans in, one glow bloom, settle', () => {
  expect(WHISPER_MOTION_MS.entrance).toBeGreaterThanOrEqual(2600);
  expect(WHISPER_MOTION_MS.entrance).toBeLessThanOrEqual(3200);
  expect(WHISPER_KEYFRAMES.map((k) => k.name)).toEqual(['approach', 'closeness', 'lean', 'nestle', 'settle']);
  const [approach] = WHISPER_KEYFRAMES;
  expect(approach!.big.opacity).toBe(0);
  expect(approach!.small.opacity).toBe(0);
  const settle = WHISPER_KEYFRAMES.at(-1)!;
  expect(settle.at).toBe(1);
  expect(settle.small).toEqual({ x: 0, y: 0, rotate: 0, opacity: 1 });
  expect(settle.big).toEqual({ x: 0, y: 0, rotate: 0, opacity: 1 });
  const glows = WHISPER_KEYFRAMES.map((k) => k.glow);
  const peak = Math.max(...glows);
  expect(glows.filter((g) => g === peak)).toHaveLength(1); // one bloom
  expect(glows.at(-1)!).toBeLessThan(peak);
});

it('animates the real brand SVG, split into its two whispers without redrawing a path', () => {
  const layers = splitWhispers(BRAND_SVG);
  expect(layers.viewBox).toBe('0 0 32 32');
  expect(layers.defs).toContain('linearGradient');
  expect(layers.big).toHaveLength(3); // the sheltering tail, the big head, its closed eyes
  expect(layers.small).toHaveLength(2); // the small head, its eyes
  for (const element of [...layers.big, ...layers.small]) expect(BRAND_SVG).toContain(element);
});

it('writes the keyframes as CSS for both layers and the glow', () => {
  const css = whisperKeyframesCss();
  expect(css).toContain('@keyframes nakama-whisper-big');
  expect(css).toContain('@keyframes nakama-whisper-small');
  expect(css).toContain('@keyframes nakama-whisper-glow');
  expect(css).toContain('100%');
});
