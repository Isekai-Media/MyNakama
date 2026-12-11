import { describe, expect, it } from 'vitest';
import { REPLY_LINE_MAX_CHARS, fitReplyLine, readReplyLine, type AvatarCommand } from './avatar.js';

const TABLE = '| a | b | c |\n|---|---|---|\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |\n| 7 | 8 | 9 |';

describe('the reply line', () => {
  it('is an avatar command with the whole text and the spoken captions', () => {
    const cmd: AvatarCommand = { v: 1, cmd: 'replyLine', text: `Here it is.\n${TABLE}`, spoken: ['Here it is.'] };
    expect(readReplyLine(JSON.parse(JSON.stringify(cmd)))).toEqual({ text: `Here it is.\n${TABLE}`, spoken: ['Here it is.'] });
  });

  it('keeps a reply that fits whole, line breaks and pipes included', () => {
    expect(fitReplyLine(`  Intro.\n${TABLE}\n`)).toBe(`Intro.\n${TABLE}`);
  });

  it('ends a reply past the cap at a line break, with an ellipsis, inside the cap', () => {
    const long = Array.from({ length: 400 }, (_, i) => `line ${i} ${'x'.repeat(30)}`).join('\n');
    const fit = fitReplyLine(long);
    expect(fit.length).toBeLessThanOrEqual(REPLY_LINE_MAX_CHARS);
    expect(fit.endsWith('\n…')).toBe(true);
    expect(long.startsWith(fit.slice(0, -2))).toBe(true);
    expect(fit.slice(0, -2).endsWith('x')).toBe(true); // a whole line, not half of one
  });

  it('reads nothing that is not a well-formed reply line', () => {
    expect(readReplyLine(null)).toBeNull();
    expect(readReplyLine({ v: 1, cmd: 'think', on: true, text: 'x' })).toBeNull();
    expect(readReplyLine({ v: 1, cmd: 'replyLine', text: 5 })).toBeNull();
    expect(readReplyLine({ v: 1, cmd: 'replyLine', text: 'ok' })).toEqual({ text: 'ok', spoken: [] });
    expect(readReplyLine({ v: 1, cmd: 'replyLine', text: 'ok', spoken: ['a', 3, null, 'b'] })).toEqual({ text: 'ok', spoken: ['a', 'b'] });
  });
});
