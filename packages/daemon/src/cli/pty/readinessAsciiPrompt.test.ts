import { describe, expect, it } from 'vitest';
import { cliReadiness } from './readiness.js';

/**
 * Pins that a persona CLI that paints the ASCII prompt reaches ready.
 *
 * On Windows, Claude Code draws its input prompt as "❯" only when it believes the terminal supports
 * Unicode (WT_SESSION, TERM=xterm-256color, …; the persona env allowlist passes only TERM through).
 * The daemon started detached with no TERM, so CLI v2.1.286 painted "> " (U+003E U+00A0) and
 * CLI_SCREEN.inputBox (❯ only) never matched. Tovar sat at "waiting for the CLI ready prompt"
 * forever, and every chat was skipped not_ready. Nothing errors or logs; Nakama is silently mute.
 *
 * Fixture: ~/.nakama/sessions/2026-10-01/tovar-11-59-01.log, byte-for-byte up to the Stop teardown
 * (the idle ready screen). It holds no account names; the cwd shows as ~\.nakama\personas\tovar.
 */
const ASCII_READY_FRAME =
  '\u001b[?9001h\u001b[?1004h\u001b[?25l\u001b[2J\u001b[m\u001b[H\u001b]0;claude\u0007\u001b[?25h\u001b[33mPermission deny rule "REPL" matches no known tool — check for typos.\u000d\u000a' +
  '\u001b[m\u001b[?25l\u001b[?2004h\u001b[?2031h\u001b[?1004h\u001b[>0q\u001b[?u\u001b[>4m\u001b[?2031l\u001b[?2004l\u001b[?2004h\u001b[?2031h\u001b[?1004h\u001b]0;✳ Claude Code\u0007\u001b[38;2;215;119;87m ▐\u001b[48;2;0;0;0m▛███▛█\u001b[m\u001b[1m\u001b[3CClaude\u001b[1CCode\u001b[38;2;153;153;153m\u001b[22m\u001b[1Cv2.1.286\u001b[38;2;215;119;87m\u000d\u000a' +
  '▝▜\u001b[48;2;0;0;0m█████\u001b[49m█▀\u001b[38;2;153;153;153m\u001b[2COpus\u001b[1C5.5\u001b[1C·\u001b[1CClaude\u001b[1CMax\u001b[38;2;215;119;87m\u000d\u000a' +
  ' ▝▝\u001b[3C▝▝\u001b[38;2;153;153;153m\u001b[3C~\\.nakama\\personas\\tovar\u001b[38;2;136;136;136m\u001b[7;1H────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────\u001b[m\u000d\u000a' +
  '>\u00a0\u001b[2mTry\u001b[1C"how\u001b[1Cdoes\u001b[1C<filepath>\u001b[1Cwork?"\u001b[38;2;136;136;136m\u001b[22m\u000d\u000a' +
  '────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────\u001b[38;2;255;107;128m\u001b[10;3H⏵⏵\u001b[1Cdon\'t\u001b[1Cask\u001b[1Con \u001b[38;2;153;153;153m(shift+tab\u001b[1Cto\u001b[1Ccycle)\u001b[1C·\u001b[1C←\u001b[1Cfor\u001b[1Cagents\u001b[47C◐\u001b[1Cmedium\u001b[1C·\u001b[1C/effort\u001b[8;3H\u001b[?25h\u001b[>0q\u001b[m\u001b[?25l\u001b[10;101H\u001b[K\u001b[8;3H\u001b[?25h';

const NBSP = '\u00a0';
const UNICODE_READY_FRAME = ASCII_READY_FRAME.replace('\r\n>' + NBSP, '\r\n\u276f' + NBSP);

describe('a CLI without a Unicode terminal still reaches the ready gate (live capture)', () => {
  it('RED today: the live ASCII-prompt boot screen reads ready', () => {
    expect(cliReadiness(ASCII_READY_FRAME)).toEqual({ state: 'ready' });
  });

  it('RED today: a populated ASCII box reads as held input, not as an endless start', () => {
    const held = ASCII_READY_FRAME.replace(/\u001b\[2mTry[^\r]*/, 'viewer text that was never submitted');
    expect(held).not.toBe(ASCII_READY_FRAME);
    expect(cliReadiness(held)).toMatchObject({ state: 'blocked', reason: 'persona_input_held' });
  });

  it('green control: the same bytes with the Unicode prompt read ready (only the glyph differs)', () => {
    expect(UNICODE_READY_FRAME).not.toBe(ASCII_READY_FRAME);
    expect(cliReadiness(UNICODE_READY_FRAME)).toEqual({ state: 'ready' });
  });

  it('green guard: an ASCII-mode trust dialog still blocks (it must never read as ready)', () => {
    const trust = '\u001b[2JAccessing workspace:\r\n>' + NBSP + '1. Yes, I trust this folder\r\n  2. No, exit';
    expect(cliReadiness(ASCII_READY_FRAME + trust)).toMatchObject({ state: 'blocked', reason: 'workspace_trust' });
  });
});
