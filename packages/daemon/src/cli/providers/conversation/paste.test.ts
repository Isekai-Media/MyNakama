/**
 * What every conversation session shares about typing into its CLI. These tests moved here, word for word, from the
 * Codex adapter's launch tests when the two functions moved to the shared home.
 */
import { describe, expect, it } from 'vitest';
import { cleanConversationText, conversationEnv, conversationPaste, TERMINAL_INPUT_MAX_CHARS } from './paste.js';

describe('the environment', () => {
  it('uses the user login in place: no copied home, no key, a terminal type', () => {
    const env = conversationEnv({ PATH: 'p', USERPROFILE: 'u', CODEX_HOME: 'copied', OPENAI_API_KEY: 'k', NO_COLOR: '1' });
    expect(env).toMatchObject({ PATH: 'p', USERPROFILE: 'u', TERM: 'xterm-256color', COLORTERM: 'truecolor' });
    for (const name of ['CODEX_HOME', 'OPENAI_API_KEY', 'NO_COLOR']) expect(env).not.toHaveProperty(name);
  });
});

describe('the paste (the Win32 key encoding)', () => {
  it('wraps plain text in a bracketed paste', () => {
    expect(conversationPaste('normal text')).toBe('\x1b[200~normal text\x1b[201~');
  });

  it('sends a non-ASCII character as Win32 key events, one per UTF-16 unit, then a key-up', () => {
    const key = (unit: number) => `\x1b[0;0;${unit};1;0;1_`;
    const up = '\x1b[0;0;0;0;0;1_';
    expect(conversationPaste('a🎤', 'win32')).toBe(`\x1b[200~a${key(0xd83c)}${key(0xdfa4)}${up}\x1b[201~`);
    expect(conversationPaste('é', 'win32')).toBe(`\x1b[200~${key(0xe9)}${up}\x1b[201~`);
    expect(conversationPaste('é', 'linux')).toBe('\x1b[200~é\x1b[201~');
  });

  it('keeps line breaks; refuses only nothing at all, or a paste the terminal worker cannot carry', () => {
    expect(conversationPaste('one\ntwo')).toBe('\x1b[200~one\ntwo\x1b[201~');
    for (const text of ['', '   ', '\x1b[1A', '\ud800']) expect(() => conversationPaste(text), JSON.stringify(text)).toThrow(/nothing to send/);
    expect(() => conversationPaste('x'.repeat(TERMINAL_INPUT_MAX_CHARS))).toThrow(/too long for the terminal/);
  });
});

/** The shape of refused turns seen in a daemon log (four spoken turns, each
 *  refused in under 5 ms as "unsupported terminal input"): the first spoken turn after the warm-up carries the whole
 *  self brief with the body's move and place lists, the companion sheet, the skill book and both long rules, and runs
 *  past the conversation prototype's 12,000-character input-box cap. Only the size is real here; the words are filler. */
const SPOKEN_TURN = `[voice conversation — the streamer is talking to you over their mic]: hey buddy, can you hear me?\n\n${
  'SELF BRIEF and lists, one body move per line: fly_fast_bank_left, a fast banked turn to the left.\n'.repeat(140)}End with the close marker.`;

describe('the cleaner (one for both providers): clean what a turn carries, never refuse it whole', () => {
  it('a spoken turn the size of a first turn after the warm-up is delivered whole', () => {
    expect(SPOKEN_TURN.length).toBeGreaterThan(12_000);
    expect(conversationPaste(SPOKEN_TURN, 'linux')).toBe(`\x1b[200~${SPOKEN_TURN}\x1b[201~`);
  });

  it('a terminal control sequence is taken out whole and never reaches the pty; the words around it go through', () => {
    const cases: [string, string][] = [
      ['x\x1b[1Ay', 'xy'], ['up\x1b[2;5Hhere', 'uphere'], ['title\x1b]0;owned\x07ok', 'titleok'], ['st\x1b]8;;u\x1b\\done', 'stdone'],
      ['a\x1bcb', 'ab'], ['c1\x9b31mred', 'c1red'], ['bell\x07 nul\x00 rub\x7f c1\x85', 'bell nul rub c1'],
    ];
    for (const [raw, clean] of cases) {
      expect(cleanConversationText(raw), JSON.stringify(raw)).toBe(clean);
      const paste = conversationPaste(raw, 'linux');
      expect(paste).toBe(`\x1b[200~${clean}\x1b[201~`);
      // The only escapes in what is typed are the paste's own two brackets.
      expect(paste.match(/\x1b/g)).toHaveLength(2);
    }
  });

  it('a string introduced one way and ended the other way is taken out whole (C1 OSC ended by ESC \\, ESC OSC ended by C1 ST)', () => {
    const cases: [string, string][] = [
      ['a\x9d0;hidden\x1b\\b', 'ab'], ['a\x1b]0;hidden\x9cb', 'ab'],
      ['a\x90q;dcs\x1b\\b', 'ab'], ['a\x1bPq;dcs\x9cb', 'ab'], ['a\x9f;apc\x07b', 'ab'],
    ];
    for (const [raw, clean] of cases) {
      expect(cleanConversationText(raw), JSON.stringify(raw)).toBe(clean);
      expect(cleanConversationText(clean)).toBe(clean);
    }
  });

  it('an unterminated string or a trailing escape leaves no ESC, C0 or C1 control behind', () => {
    for (const raw of ['a\x1b]0;hidden', 'a\x1b', 'a\x9d0;hidden', 'a\x1b[\x1b[0m2Jb', 'a\x9d0;x\x1b', 'a\x1b]0;x\x9d']) {
      const clean = cleanConversationText(raw);
      expect(clean, JSON.stringify(raw)).not.toMatch(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/);
      expect(cleanConversationText(clean), JSON.stringify(raw)).toBe(clean);
    }
  });

  it('a tab is a space, a carriage return a line break, and half an emoji is dropped', () => {
    expect(cleanConversationText('a\tb\r\nc\rd')).toBe('a b\nc\nd');
    expect(cleanConversationText('mic \ud83c then')).toBe('mic  then');
    expect(cleanConversationText('whole 🎤 stays')).toBe('whole 🎤 stays');
  });

  it('a leading mark either CLI acts on is quoted into plain text, never refused: shell mode, a command, a note, a job, a file, a skill', () => {
    const cases: [string, string][] = [
      ['!whoami', '"!whoami"'], ['  !echo x > y', '"!echo x > y"'], ['/quit', '"/quit"'], ['  /model', '"/model"'],
      ['#remember this', '"#remember this"'], ['&job', '"&job"'], ['@C:/secrets.txt', '"@C:/secrets.txt"'], ['$skill', '"$skill"'],
      ['\n!whoami', '"!whoami"'], ['\x1b[1A/quit', '"/quit"'], ['\t/quit', '"/quit"'],
    ];
    for (const [raw, clean] of cases) expect(cleanConversationText(raw), JSON.stringify(raw)).toBe(clean);
  });

  it('a mark later in the line is only text, and cleaning twice is cleaning once', () => {
    expect(cleanConversationText('[chat] wow! #1 @you & me / them')).toBe('[chat] wow! #1 @you & me / them');
    for (const raw of ['!whoami', 'x\x1b[1Ay\tz', 'a\x9d0;hidden\x1b\\b', '\x9d0;t\x1b\\!whoami', SPOKEN_TURN]) expect(cleanConversationText(cleanConversationText(raw))).toBe(cleanConversationText(raw));
  });
});
