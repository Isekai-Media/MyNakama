import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CLI_RUNNING_DETAIL, cliReadiness, paintsInput, screenText } from './readiness.js';

describe('the screen\'s traces of a line sent to the CLI (the evidence a dropped line lacks)', () => {
  const line = 'Is fire cold?\nsecond row';
  it('nothing painted, or only another turn\'s end, is no trace', () => {
    expect(paintsInput('', line)).toBe(false);
    expect(paintsInput('\x1b[11;1H✻ Sautéed for 1s\x1b[K\r\n\x1b[14;1H❯ \x1b[K\r\n' + '─'.repeat(120), line)).toBe(false);
  });
  it('a running footer is a trace, whatever else is painted', () => {
    expect(paintsInput('\x1b[22;3H⏵⏵ don\'t ask on · esc\x1b[1Cto\x1b[1Cinterrupt', line)).toBe(true);
  });
  it('the paste placeholder is a trace', () => {
    expect(paintsInput('\x1b[14;1H❯ [Pasted text #1 +1 lines]', line)).toBe(true);
  });
  it('an echo of the first row is a trace, however the cursor spaced it', () => {
    expect(paintsInput('\x1b[14;3HIs\x1b[1Cfire\x1b[1Ccold?', line)).toBe(true);
    expect(paintsInput('\x1b[14;3Hsecond row', line)).toBe(false);
  });
  it('a key with no pasted text has no echo to find', () => {
    expect(paintsInput('\x1b[14;3Hanything at all', '')).toBe(false);
  });
});

/**
 * The short-answer wedge (a live probe, 2026-11-11, Claude Code 2.1.322). After a one-line
 * answer the CLI does not paint a new input box. It repaints a few cells: once the prompt row, the
 * bottom rule and the footer; once the prompt row and then the footer row in place, from the column
 * where "esc to interrupt" stood. The last WHOLE box in the stream is still the one painted at submit,
 * with the running footer under it, so the role CLI read as `CLI turn is still running` for good.
 * A stream of repaints cannot say what is on the screen now. The CLI's own record can say the turn
 * ended, and the caller hands that word in: a running footer is then history. Everything else the
 * screen says (trust, review, held input, no prompt yet) stands.
 *
 * Fixture: `__fixtures__/claude-v2.1.322-short-answer-prompt-row-repaint.live.json`, the live chunks
 * joined byte for byte. `turns[n]` marks where the submit's running paint ends, where the chunk that
 * paints the reply starts, and where that chunk (the turn-end repaint) ends.
 */
interface Turn { runningPaintEnd: number; replyPaintAt: number; turnEnd: number }
const live = JSON.parse(readFileSync(fileURLToPath(new URL(
  './__fixtures__/claude-v2.1.322-short-answer-prompt-row-repaint.live.json', import.meta.url)), 'utf8')) as
  { cols: number; buffer: string; chunkEnds: number[]; turns: Turn[] };
const rule = '─'.repeat(live.cols);
const [first, second] = live.turns as [Turn, Turn];
const ended = { turnEnded: true };
const running = { state: 'starting', detail: CLI_RUNNING_DETAIL };
const upTo = (end: number) => live.buffer.slice(0, end);

describe('live 2.1.322: what the two turn-end repaints hold', () => {
  it('turn 1 repaints the prompt row, one rule and a footer that is not running; no top rule', () => {
    const repaint = screenText(live.buffer.slice(first.replyPaintAt, first.turnEnd), live.cols);
    expect(repaint).toContain('🎤 Reply:');
    expect(repaint).toMatch(new RegExp(`\\n❯[^\\S\\n]\\n${rule}\\n`)); // ❯ + U+00A0, nothing typed
    expect(repaint.match(/─{20,}/g)).toHaveLength(1);
    expect(repaint).not.toMatch(/esc\s+to\s+interrupt/i);
  });

  it('turn 2 paints no rule at all and overwrites the footer row in place', () => {
    const raw = live.buffer.slice(second.replyPaintAt, second.turnEnd);
    expect(raw).toContain('🎤 Reply:');
    expect(raw).not.toContain('─');
    expect(raw).not.toMatch(/esc/i);
    // The running footer was painted on this row at submit; the turn end writes into the same row.
    const footerRow = live.buffer.slice(second.replyPaintAt - 1200, second.runningPaintEnd).match(/\x1b\[(\d+);3H⏵⏵/)![1];
    expect(raw).toContain(`\x1b[${footerRow};`);
  });

  it('the screen alone still reads running after both answers: the stream cannot say', () => {
    expect(cliReadiness(upTo(first.turnEnd), live.cols)).toMatchObject(running);
    expect(cliReadiness(upTo(second.turnEnd), live.cols)).toMatchObject(running);
    expect(cliReadiness(live.buffer, live.cols)).toMatchObject(running);
  });
});

describe('the record says the turn ended: a running footer is history', () => {
  it.each([['turn 1', first], ['turn 2', second]] as const)('RED before the cure: ready after %s', (_label, turn) => {
    expect(cliReadiness(upTo(turn.turnEnd), live.cols, ended)).toEqual({ state: 'ready' });
  });

  it('ready through every later live chunk', () => {
    for (const end of live.chunkEnds.filter((e) => e >= second.turnEnd)) {
      expect(cliReadiness(upTo(end), live.cols, ended)).toEqual({ state: 'ready' });
    }
  });

  it('a trust dialog still blocks', () => {
    expect(cliReadiness(upTo(second.turnEnd) + '\x1b[2J\r\nAccessing workspace: C:\\x\r\n❯ 1. Yes, I trust this folder\r\n', live.cols, ended))
      .toMatchObject({ state: 'blocked', reason: 'workspace_trust' });
  });

  it('a review banner still holds the input', () => {
    expect(cliReadiness(upTo(second.turnEnd) + `\r\n${rule}\r\n❯ \r\n${rule}\r\n  review and press Enter to send\r\n`, live.cols, ended))
      .toMatchObject({ state: 'blocked', reason: 'persona_input_held', review: true });
  });

  it('text left in the box still holds the input', () => {
    expect(cliReadiness(upTo(second.turnEnd) + `\r\n${rule}\r\n❯ somebody else typed this\r\n${rule}\r\n  esc to interrupt\r\n`, live.cols, ended))
      .toMatchObject({ state: 'blocked', reason: 'persona_input_held', input: 'somebody else typed this' });
  });

  it('with no input box painted yet there is still no ready prompt', () => {
    expect(cliReadiness('\x1b[2J\r\nstarting up… esc to interrupt\r\n', live.cols, ended)).toMatchObject({ state: 'starting' });
    expect(cliReadiness('', live.cols, ended)).toMatchObject({ state: 'starting' });
  });
});

describe('a turn that is still running reads as running', () => {
  it.each([['turn 1', first], ['turn 2', second]] as const)('at every live chunk of %s until its reply is painted', (_label, turn) => {
    const during = live.chunkEnds.filter((e) => e >= turn.runningPaintEnd && e <= turn.replyPaintAt);
    expect(during.length).toBeGreaterThan(3);
    for (const end of during) expect(cliReadiness(upTo(end), live.cols)).toMatchObject(running);
  });

  it('the record saying nothing, or saying the turn is open, changes nothing', () => {
    expect(cliReadiness(upTo(second.runningPaintEnd), live.cols, {})).toMatchObject(running);
    expect(cliReadiness(upTo(second.runningPaintEnd), live.cols, { turnEnded: false })).toMatchObject(running);
  });
});
