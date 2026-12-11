/** Overview and Streamer pair their cards from lg (2026-11-24); every other screen keeps the kit's scale. */
import { expect, it } from 'vitest';
import { columnsOn } from './useCardColumns.ts';

it('paired: one column below lg, two from lg, never three', () => {
  expect([900, 1023, 1024, 1100, 1600, 2560].map((w) => columnsOn('paired', w))).toEqual([1, 1, 2, 2, 2, 2]);
});

it('default: unchanged, two from xl and three from 2xl', () => {
  expect([900, 1100, 1280, 1600].map((w) => columnsOn('default', w))).toEqual([1, 1, 2, 3]);
});
