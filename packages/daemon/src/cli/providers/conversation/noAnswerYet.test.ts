/**
 * The honest timeout line: a turn whose CLI gave no
 * answer in its wait says so plainly and names the likely cause, because a real Codex 0.172.0 429 paints nothing on
 * its screen (measured live: the screen stays on "Working (0s • esc to interrupt)" for the whole Retry-After) and so
 * cannot be told apart from any other silence. It never says the warm-up "did not finish".
 */
import { describe, expect, it } from 'vitest';
import { isNoAnswerYetLine, NO_ANSWER_YET, noAnswerYetLine, serverBusyLine } from './refusal.js';

describe('noAnswerYetLine', () => {
  it('RED: is the ruling\'s words, named for the CLI', () => {
    expect(noAnswerYetLine('Codex')).toBe('Codex has not answered yet; it may be busy on its servers, try again in a few minutes.');
    expect(noAnswerYetLine('Claude')).toBe('Claude has not answered yet; it may be busy on its servers, try again in a few minutes.');
  });

  it('RED: never says the warm-up did not finish, or that it did not reply in time', () => {
    expect(noAnswerYetLine('Codex')).not.toMatch(/warm-up|warm up|did not finish|in time/i);
  });

  it('RED: every named line carries the shared words a reader matches on', () => {
    for (const name of ['Codex', 'Claude', 'The CLI']) expect(noAnswerYetLine(name)).toContain(NO_ANSWER_YET);
  });

  it('RED: is told apart from every other failure line', () => {
    expect(isNoAnswerYetLine(noAnswerYetLine('Codex'))).toBe(true);
    for (const other of ['the CLI did not reply in time', serverBusyLine('Codex'), 'Codex did not finish its turn in time.', '', undefined]) {
      expect(isNoAnswerYetLine(other)).toBe(false);
    }
  });
});
