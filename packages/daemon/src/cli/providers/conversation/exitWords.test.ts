import { describe, expect, it } from 'vitest';
import { EXIT_WORDS_MAX_CHARS, exitWords } from './exitWords.js';

describe('what a CLI said as it died at start-up', () => {
  it('is its error line, without colours, title or the usage block after it', () => {
    const raw = "\x1b]0;codex\x07\x1b[H\x1b[1;31merror:\x1b[m unexpected argument '--no-daemon' found\x1b[3;3Htip: a similar argument exists\x1b[5;1HUsage: codex [OPTIONS]";
    expect(exitWords(raw)).toBe("error: unexpected argument '--no-daemon' found");
  });

  it('is its last line when it wrote no error line', () => {
    expect(exitWords('Starting…\r\nYou are not signed in. Run codex login.\r\n')).toBe('You are not signed in. Run codex login.');
  });

  it('is nothing when the CLI wrote nothing readable', () => {
    expect(exitWords('')).toBeUndefined();
    expect(exitWords('\x1b[?25l\x1b[2J\x1b[H')).toBeUndefined();
  });

  it('carries no control character and is capped', () => {
    const words = exitWords(`error: ${'x'.repeat(1000)}\x07\x00`)!;
    expect(words.length).toBe(EXIT_WORDS_MAX_CHARS);
    expect(words).not.toMatch(/[\x00-\x1f\x7f]/);
  });
});
