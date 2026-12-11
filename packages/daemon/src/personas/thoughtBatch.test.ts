/** Idle thought cues written by the AI: the ask names the persona and its own cues, and the answer becomes a clean
 *  queue (one cue per line, no list marks, no repeats, at most the count). */
import { expect, it } from 'vitest';
import { THOUGHT_BATCH_DEFAULT, THOUGHT_BATCH_MAX, THOUGHT_MAX_CHARS, buildThoughtPrompt, parseThoughtBatch, thoughtCount } from './thoughtBatch.js';

it('asks for fifty by default and never more than the cap', () => {
  expect(THOUGHT_BATCH_DEFAULT).toBe(50);
  expect(thoughtCount(undefined)).toBe(50);
  expect(thoughtCount('50')).toBe(50);
  expect(thoughtCount(12.7)).toBe(12);
  expect(thoughtCount(0)).toBe(1);
  expect(thoughtCount(10_000)).toBe(THOUGHT_BATCH_MAX);
});

it('the ask names the persona, the count, and quotes its own cues as the style', () => {
  const prompt = buildThoughtPrompt({ name: 'Sable', seeds: ['I wonder what we play next.', '  '] }, 50);
  expect(prompt).toContain('Write 50 short idle thoughts Sable might think');
  expect(prompt).toContain('- I wonder what we play next.');
  expect(prompt).toContain('one thought per line');
  expect(buildThoughtPrompt({ name: '', seeds: [] }, 3)).not.toContain('Match the style');
});

it('the answer becomes a queue: list marks and quotes off, headings and repeats dropped, cut to the count', () => {
  const reply = ['Here are your thoughts:', '1. I love a quiet chat.', '- "Snacks first, then games."', '* i love a quiet chat.', '', '• What a cozy day.', '2) One more.'].join('\n');
  expect(parseThoughtBatch(reply, 10)).toEqual(['I love a quiet chat.', 'Snacks first, then games.', 'What a cozy day.', 'One more.']);
  expect(parseThoughtBatch(reply, 2)).toEqual(['I love a quiet chat.', 'Snacks first, then games.']);
  expect(parseThoughtBatch('x'.repeat(1000), 5)[0]).toHaveLength(THOUGHT_MAX_CHARS);
});
