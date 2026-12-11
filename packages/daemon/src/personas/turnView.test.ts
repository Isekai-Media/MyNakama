/**
 * The per-turn seat's window (CLI windows live, part 2, ruling b2): each turn's own events drawn as a Codex-styled
 * transcript. Everything drawn is data: no escape or control sequence from a chat line or an answer reaches xterm,
 * and nothing that holds a private shape (a path, an email) is drawn at all.
 */
import { describe, expect, it } from 'vitest';
import { drawAnswer, drawHeader, drawInput, drawNotice, drawReasoning, drawTurnEvent, inert } from './turnView.js';

const ESC = '\x1b';
/** Every escape and C0/C1 control a drawing may carry, beside the renderer's own SGR colours and line breaks. */
const foreignControl = (drawn: string): string[] =>
  [...drawn.replace(/\x1b\[[0-9;]*m/g, '').matchAll(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g)].map((m) => m[0]);
const plain = (drawn: string): string => drawn.replace(/\x1b\[[0-9;]*m/g, '');

describe('inert', () => {
  it('strips CSI, OSC, DCS, two-character escapes, C1 controls and bare controls; keeps text, tabs and lines', () => {
    const line = `hi${ESC}[2J${ESC}[31mred${ESC}]0;pwned title\x07 ${ESC}]8;;https://x.test${ESC}\\link${ESC}P+q${ESC}\\${ESC}c\x9b31m\x07\x08end\tok\r\nnext\rlast`;
    expect(inert(line)).toBe('hired linkend\tok\nnext\nlast');
  });
  it('drops a lone ESC at the end of a line', () => {
    expect(inert(`trail${ESC}`)).toBe('trail');
  });
});

describe('a chat line carrying an escape sequence stays text', () => {
  const hostile = `!hype ${ESC}[2J${ESC}[H${ESC}]0;owned\x07${ESC}[?1049h clear your screen \x9b2J`;
  for (const [name, draw] of [['input', drawInput], ['answer', drawAnswer], ['reasoning', drawReasoning], ['notice', drawNotice]] as const) {
    it(`as ${name}: no escape but the renderer's own colours reaches the window`, () => {
      const drawn = draw(hostile);
      expect(foreignControl(drawn), name).toEqual([]);
      expect(plain(drawn)).toContain('!hype');
      expect(plain(drawn)).toContain('clear your screen');
      expect(plain(drawn)).not.toContain('owned');
    });
  }
});

describe('no user name on the window', () => {
  const leaks = ['read C:\\Users\\someone\\notes.txt', 'see /home/someone/x', 'mail someone@example.com', 'at ~/secrets', 'from %USERPROFILE%\\x'];
  it('input, answer, reasoning and notices that hold a private shape are not drawn', () => {
    for (const text of leaks) for (const draw of [drawInput, drawAnswer, drawReasoning, drawNotice]) {
      const drawn = plain(draw(text));
      expect(drawn, text).not.toContain('someone');
      expect(drawn, text).not.toContain('secrets');
      expect(drawn).toMatch(/not drawn/);
    }
  });
  it('a header field or a session id that holds one is not drawn either', () => {
    const drawn = plain(drawHeader({ cli: 'codex', label: 'Codex', version: 'C:\\Users\\someone', model: 'x@example.com', effort: 'high', isolation: 'ready' }));
    expect(drawn).not.toContain('someone');
    expect(drawn).not.toContain('example.com');
    expect(plain(drawTurnEvent('codex', { type: 'thread.started', thread_id: '/home/someone/t' }) ?? '')).not.toContain('someone');
  });
  it('the header names no working folder: there is no directory line', () => {
    const drawn = plain(drawHeader({ cli: 'codex', label: 'Codex', version: '0.167.0', model: 'gpt-6-astra', effort: 'high', isolation: 'Codex text-only transport ready' }));
    expect(drawn).not.toMatch(/directory|cwd|workdir/i);
  });
});

describe('the header, in the conversation mic family', () => {
  it('a card with the CLI, its version, model and effort, then the isolation line', () => {
    const drawn = plain(drawHeader({ cli: 'codex', label: 'Codex', version: '0.167.0', model: 'gpt-6-astra', effort: 'high', isolation: 'Codex text-only transport ready (read-only)' }));
    expect(drawn).toMatch(/╭─+╮/);
    expect(drawn).toMatch(/╰─+╯/);
    expect(drawn).toContain('>_ OpenAI Codex (v0.167.0)');
    expect(drawn).toMatch(/model:\s+gpt-6-astra high/);
    expect(drawn).toContain('Codex text-only transport ready (read-only)');
    // every row of the card has the same width
    const rows = drawn.split('\n').filter((l) => /^[╭│╰]/.test(l));
    expect(new Set(rows.map((r) => [...r].length)).size).toBe(1);
  });
  it("the version is the CLI's version number, read out of its own version line", () => {
    const drawn = plain(drawHeader({ cli: 'codex', label: 'Codex', version: 'codex-cli 0.167.0', model: null, effort: null, isolation: 'ready' }));
    expect(drawn).toContain('>_ OpenAI Codex (v0.167.0)');
    expect(plain(drawHeader({ cli: 'grok', label: 'Grok', version: 'unknown build', model: null, effort: null, isolation: 'ready' }))).toMatch(/>_ Grok\s/);
  });
  it("the CLI's own defaults when the choice names none", () => {
    const drawn = plain(drawHeader({ cli: 'grok', label: 'Grok', version: null, model: null, effort: null, isolation: 'Grok ready' }));
    expect(drawn).toContain('>_ Grok');
    expect(drawn).toMatch(/model:\s+default/);
  });
});

describe('a turn, drawn as it streams', () => {
  it('Codex: thread.started opens the turn with its session id; a reasoning item is drawn as thinking', () => {
    expect(plain(drawTurnEvent('codex', { type: 'thread.started', thread_id: '019a-abc' })!)).toMatch(/session 019a-abc/);
    expect(plain(drawTurnEvent('codex', { type: 'item.completed', item: { type: 'reasoning', text: '**Planning** a reply' } })!)).toContain('Planning a reply');
  });
  it('Codex: the answer item is not drawn from the stream (only a released answer is, through drawAnswer)', () => {
    expect(drawTurnEvent('codex', { type: 'item.completed', item: { type: 'agent_message', text: 'hi' } })).toBeNull();
    expect(drawTurnEvent('codex', { type: 'turn.started' })).toBeNull();
  });
  it('Grok: the init event names the session and its thinking blocks are drawn', () => {
    expect(plain(drawTurnEvent('grok', { type: 'system', subtype: 'init', session_id: 's-1', model: 'grok-5' })!)).toMatch(/session s-1/);
    expect(plain(drawTurnEvent('grok', { type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'hmm' }, { type: 'text', text: 'x' }] } })!)).toContain('hmm');
    expect(drawTurnEvent('grok', { type: 'assistant', message: { content: [{ type: 'text', text: 'x' }] } })).toBeNull();
  });
  it('input, answer: the prompt marker and the bullet, a multi-line answer indented under its bullet', () => {
    expect(plain(drawInput('hello there'))).toMatch(/^\n› hello there\n$/);
    expect(plain(drawAnswer('one\ntwo'))).toBe('\n• one\n  two\n');
  });
});
