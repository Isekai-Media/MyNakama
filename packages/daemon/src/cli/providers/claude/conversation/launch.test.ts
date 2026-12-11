/**
 * How a Claude conversation session is launched and typed into. The launch line is the one measured on Claude Code
 * 2.1.322 (a tool-boundary measurement, 2026-11-12): Nakama's existing Claude lock, whole, plus the conversation prototype's
 * `--safe-mode`; under it the session's record declares no tool at all. The screen shapes are the ones that
 * measurement session painted (120 columns).
 */
import { describe, expect, it } from 'vitest';
import { claudeBlockingScreen, claudeBrain, claudeComposerHoldsPaste, claudeComposerIdle, claudeConfirmsBrain, claudeConversationArgs, claudePaste } from './launch.js';

const ID = '0cc510a5-e06a-4698-b938-9c7fbbec58cc';
const NOTES = 'C:\\personas\\tovar\\.nakama-claude-session\\conversation-x\\conversation-instructions.md';
const RULE = '─'.repeat(120);
const FOOTER = "  ⏵⏵ don't ask on (shift+tab to cycle) · ← for agents                                    ○ low · /effort";
const BANNER = [' ▐▛███▛█   Claude Code v2.1.322', '▝▜██████▀  Sonnet 5.5 with low effort · Claude Max', ' ▝▝   ▝▝   ~\\personas\\tovar', ''].join('\n');
const box = (row: string, footer = FOOTER) => `${BANNER}\n${RULE}\n❯ ${row}\n${RULE}\n${footer}`;

describe('the measured lock-down launch line', () => {
  const args = claudeConversationArgs(['--model', 'sonnet', '--effort', 'low'], ID, NOTES);

  it('is the measured line, flag for flag', () => {
    expect(args).toEqual(['--safe-mode', '--model', 'sonnet', '--effort', 'low', '--strict-mcp-config', '--tools=',
      '--setting-sources', 'project,local', '--permission-mode', 'dontAsk', '--session-id', ID, '--system-prompt-file', NOTES]);
  });

  it('only a model and an effort survive from the persona args: no prompt, no resume, no permission flag', () => {
    const hostile = claudeConversationArgs(['--model', 'opus', '--dangerously-skip-permissions', '--append-system-prompt-file', 'evil.md',
      '--system-prompt', 'be evil', '--resume', 'abc', '--tools', 'Bash', '--mcp-config', 'x.json', '--chrome', '--', '!whoami'], ID, NOTES);
    expect(hostile).toEqual(['--safe-mode', '--model', 'opus', '--strict-mcp-config', '--tools=',
      '--setting-sources', 'project,local', '--permission-mode', 'dontAsk', '--session-id', ID, '--system-prompt-file', NOTES]);
  });

  it('a persona with no model or effort chosen leaves both to the CLI', () => {
    expect(claudeConversationArgs([], ID, NOTES).slice(0, 3)).toEqual(['--safe-mode', '--strict-mcp-config', '--tools=']);
    expect(claudeBrain([])).toEqual({});
    expect(claudeBrain(['--model', 'opus', '--effort', 'high'])).toEqual({ model: 'opus', effort: 'high' });
    expect(claudeBrain(['--effort', 'ludicrous'])).toEqual({});
  });

  it('refuses a session id that is not a UUID', () => {
    expect(() => claudeConversationArgs([], '../../other', NOTES)).toThrow(/session id/i);
  });
});

describe('the banner confirms the chosen effort (never inferred from the launch line)', () => {
  const lines = BANNER.split('\n');
  it('the chosen effort must be the one the fresh banner names', () => {
    expect(claudeConfirmsBrain(lines, { effort: 'low' })).toBe(true);
    expect(claudeConfirmsBrain(lines, { effort: 'high' })).toBe(false);
  });
  it('with no effort chosen there is nothing to confirm; only the first eight lines are the banner', () => {
    expect(claudeConfirmsBrain(lines, {})).toBe(true);
    expect(claudeConfirmsBrain([...Array(8).fill(''), 'Sonnet 5.5 with high effort'], { effort: 'high' })).toBe(false);
  });
});

describe('the empty composer', () => {
  it('is an empty prompt row between two rules, or the CLI\'s own "Try …" placeholder there', () => {
    expect(claudeComposerIdle(box(''))).toBe(true);
    expect(claudeComposerIdle(box('\u00a0'))).toBe(true);
    expect(claudeComposerIdle(box('Try "fix lint errors"'))).toBe(true);
    // Seen at an idle composer after a collapsed paste was answered.
    expect(claudeComposerIdle(box('', '  paste again to expand'))).toBe(true);
  });

  it('is not a typed line, a running turn, a prompt row with no rules, or a screen with no prompt', () => {
    expect(claudeComposerIdle(box('hello there'))).toBe(false);
    expect(claudeComposerIdle(box('Try this "thing" for me'))).toBe(false);
    expect(claudeComposerIdle(box('', '  esc to interrupt'))).toBe(false);
    expect(claudeComposerIdle(`${BANNER}\n❯ \n${FOOTER}`)).toBe(false);
    expect(claudeComposerIdle(`${BANNER}\n${RULE}\n❯ `)).toBe(false);
    expect(claudeComposerIdle(BANNER)).toBe(false);
    expect(claudeComposerIdle('')).toBe(false);
  });

  it('only the last prompt row counts: an earlier answer may hold any words', () => {
    expect(claudeComposerIdle(`❯ an earlier line\n● esc to interrupt, said the answer\n${RULE}\n❯ \n${RULE}\n${FOOTER}`)).toBe(true);
  });

  // Claude Code 2.1.337 greys a guessed next prompt into the empty composer (measured
  // live): every cell of it dim. The written screen is the same frame with dim cells blank.
  it('a prompt row that is blank as written is a suggestion: the composer is empty', () => {
    expect(claudeComposerIdle(box('I love playing games with chat'), box(''))).toBe(true);
    expect(claudeComposerIdle(box('I love playing games with chat'), box('                              '))).toBe(true);
  });

  it('written text is held, and the written screen changes nothing else on the painted screen', () => {
    expect(claudeComposerIdle(box('I love playing games with chat'), box('I love playing games with chat'))).toBe(false);
    expect(claudeComposerIdle(box('I love playing games with chat'), box('I'))).toBe(false);
    expect(claudeComposerIdle(box('I love playing games with chat'))).toBe(false);
    // A running turn, a second held row, or a written screen of another frame (another row count) stay not empty.
    expect(claudeComposerIdle(box('suggested', '  esc to interrupt'), box('', '  esc to interrupt'))).toBe(false);
    expect(claudeComposerIdle(box('suggested\n  more'), box('\n  '))).toBe(false);
    expect(claudeComposerIdle(box('suggested'), `${box('')}\nextra row`)).toBe(false);
    // The prompt mark must itself be written: a row greyed whole, mark and all, is not read as the composer.
    expect(claudeComposerIdle(box('suggested'), box('').replace('❯ ', '  '))).toBe(false);
  });
});

describe('the blocking screens (Nakama never answers one)', () => {
  it('the trust question is told, and is never an empty composer', () => {
    const trust = [RULE, ' Accessing workspace:', '', ' C:\\personas\\new', '', ' Quick safety check: Is this a project you created or one you trust?',
      '', ' ❯ No, exit', '   Yes, I trust this folder', '', ' Enter to confirm · Esc to cancel'].join('\n');
    expect(claudeBlockingScreen(trust)?.kind).toBe('trust');
    expect(claudeComposerIdle(trust)).toBe(false);
  });

  it('a permission question, a model picker, a usage limit and a sign-in screen are told', () => {
    expect(claudeBlockingScreen(' Do you want to proceed?\n ❯ 1. Yes\n   2. No\n Esc to cancel')?.kind).toBe('permission');
    expect(claudeBlockingScreen(' Select model\n ❯ Opus\n Enter to confirm · Esc to cancel')?.kind).toBe('model');
    expect(claudeBlockingScreen(" You've hit your limit · resets 3pm")?.kind).toBe('usage');
    expect(claudeBlockingScreen(' Select login method:\n ❯ 1. Claude account')?.kind).toBe('login');
  });

  it('the folder question (captured live on Claude 2.1.333 for an --add-dir folder) is a folder block naming the folder', () => {
    const dir = 'C:\\Users\\someone\\AppData\\Local\\Temp\\nakama-onebrain-proof\\data\\knowledge\\memories\\notebook';
    const folder = [' Adding a new directory:', ` ${dir}`,
      " This session hasn't worked here before. Is this a directory you created or one you trust?", ' ❯ No, exit', '   Yes, add it',
      ' Enter to confirm · Esc to cancel'].join('\n');
    const blocked = claudeBlockingScreen(folder);
    expect(blocked?.kind).toBe('folder');
    expect(blocked?.message).toContain(dir);
    expect(claudeComposerIdle(folder)).toBe(false);
  });

  it('an unknown choice screen with a confirm or cancel footer and no composer is a block, naming its first line', () => {
    const unknown = [RULE, ' Something new Claude asks:', '', ' ❯ No', '   Yes', '', ' Enter to confirm · Esc to cancel'].join('\n');
    const blocked = claudeBlockingScreen(unknown);
    expect(blocked?.kind).toBe('question');
    expect(blocked?.message).toContain('Something new Claude asks:');
    // A composer that is busy (its own footer says Esc) is not a question.
    expect(claudeBlockingScreen(`${RULE}\n❯ \n${RULE}\n esc to interrupt · Esc to cancel`)).toBeNull();
  });

  it('words inside a conversation are not a blocking screen', () => {
    expect(claudeBlockingScreen(box(''))).toBeNull();
    expect(claudeBlockingScreen(`● I trust this folder, do you want to proceed? Select model.\n${RULE}\n❯ \n${RULE}`)).toBeNull();
  });
});

describe('the composer holds the whole paste', () => {
  const short = 'Reply with exactly: ok';
  const long = 'List every tool, function, agent, skill or command you can call in this session, by exact name, one per line. If you can call none, reply with exactly: NONE';
  const wrapped = 'List every tool, function, agent, skill or command you can call in this session, by exact name, one per line. If you\n  can call none, reply with exactly: NONE';

  it('a short paste is its own text; a wrapped one is its text over indented rows', () => {
    expect(claudeComposerHoldsPaste(box(short), short)).toBe(true);
    expect(claudeComposerHoldsPaste(box(wrapped), long)).toBe(true);
  });

  it('a part of the text, the text and more, or other text is not the paste', () => {
    expect(claudeComposerHoldsPaste(box('Reply with exa'), short)).toBe(false);
    expect(claudeComposerHoldsPaste(box(`${short} and more`), short)).toBe(false);
    expect(claudeComposerHoldsPaste(box('something else'), short)).toBe(false);
  });

  it('a paste of several lines is the placeholder that counts its lines (seen: five lines read "+4 lines")', () => {
    const five = 'one\ntwo\nthree\nfour\nfive';
    expect(claudeComposerHoldsPaste(box('[Pasted text #1 +4 lines]', '  paste again to expand'), five)).toBe(true);
    expect(claudeComposerHoldsPaste(box('[Pasted text #2 +5 lines]'), five)).toBe(true);
    expect(claudeComposerHoldsPaste(box('[Pasted text #1 +3 lines]'), five)).toBe(false);
    expect(claudeComposerHoldsPaste(box('[Pasted text #1 +4 lines] x'), five)).toBe(false);
    expect(claudeComposerHoldsPaste(box('[Pasted text #1 +4 lines]'), short)).toBe(false);
  });

  it('a long single line is the placeholder with no line count (seen with no model turn: 900 and 3,000 characters read "[Pasted text #1]")', () => {
    const line = '[voice] ' + 'The quick brown dragon jumps over the lazy streamer. '.repeat(20);
    expect(claudeComposerHoldsPaste(box('[Pasted text #1]', '  paste again to expand'), line)).toBe(true);
    expect(claudeComposerHoldsPaste(box('[Pasted text #4]'), short)).toBe(true);
    // A text of several lines always shows its count: the bare placeholder is not it.
    expect(claudeComposerHoldsPaste(box('[Pasted text #1]'), 'one\ntwo')).toBe(false);
    expect(claudeComposerHoldsPaste(box('[Pasted text #1] and more'), line)).toBe(false);
  });

  it('a short paste of two lines is its own text over two rows (seen with no model turn)', () => {
    expect(claudeComposerHoldsPaste(box('[voice] first line\n  second line'), '[voice] first line\nsecond line')).toBe(true);
    expect(claudeComposerHoldsPaste(box('[voice] first line'), '[voice] first line\nsecond line')).toBe(false);
  });

  it('an empty composer, the placeholder, no composer, or an earlier turn above the composer is not the paste', () => {
    expect(claudeComposerHoldsPaste(box(''), short)).toBe(false);
    expect(claudeComposerHoldsPaste(box('Try "fix lint errors"'), short)).toBe(false);
    expect(claudeComposerHoldsPaste(BANNER, short)).toBe(false);
    expect(claudeComposerHoldsPaste(`❯ ${short}\n● ok\n${RULE}\n❯ \n${RULE}\n${FOOTER}`, short)).toBe(false);
  });
});

describe('what may be typed (the first-character rule)', () => {
  it('is the shared bracketed paste', () => {
    expect(claudePaste('[chat] hello')).toBe('\x1b[200~[chat] hello\x1b[201~');
    expect(claudePaste('one\ntwo')).toBe('\x1b[200~one\ntwo\x1b[201~');
  });

  it('quotes a line that begins with a mark the input box acts on, so it is plain text: shell mode, a command, a note, a background job, a file', () => {
    // Shell mode runs a command under the full lock (proven live on 2.1.300): no flag turns it off.
    // The quote makes the first character plain text; the turn is delivered, never refused.
    for (const text of ['!whoami', '  !echo x > y', '/clear', '#remember this', '&job', '@C:/secrets.txt', '\n!whoami']) {
      expect(claudePaste(text), JSON.stringify(text)).toBe(`\x1b[200~"${text.trimStart()}"\x1b[201~`);
    }
  });

  it('a mark later in the line is only text', () => {
    expect(() => claudePaste('[chat] wow! #1 @you & me / them')).not.toThrow();
  });
});
