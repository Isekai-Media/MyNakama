import { describe, expect, it } from 'vitest';
import { cliReadiness } from './readiness.js';

/**
 * Pins that a full-width box rule followed by the prompt with NO line break reads as a fresh empty input, so the
 * turn settles.
 *
 * Live, CLI v2.1.289, the version-canary self-check on a dev daemon: canary_alice and
 * canary_bob were each answered with their own token, but the check then failed with
 * "CLI did not return to a fresh empty input" after 60 s. After bob's reply the CLI painted the
 * box's top rule as exactly 120 box characters (the PTY width, cli/pty/client.ts cols = 120) and
 * then "> " with no CRLF: the terminal's autowrap puts the prompt on the next row, but the byte
 * stream has no newline. CLI_SCREEN.inputBox requires `rule \r?\n prompt`, so cliReadiness(fresh)
 * stays not_ready and PersonaModule.chatInputPending stays true forever. The same session painted
 * alice's box with a CRLF (ready), so the shape varies per repaint, not per version.
 *
 * The same gate guards ordinary chat (stream/chat/dispatcher.ts: chatInputPending -> skipped
 * persona_turn_unsettled), so a reply painted this way leaves the next viewers unanswered
 * until some later repaint. That consequence is [INFERRED] from the code; only the canary was
 * measured live (chat was held cli_unproven).
 *
 * Fixtures: ~/.nakama/sessions/2026-10-04/tovar-15-11-39.log, byte-for-byte from each reply's
 * "End" marker (where markChatInput's checkpoint sits) to the end of that repaint. The tokens
 * are the check's random nonces; no account names or paths.
 */
const RULE = '─'.repeat(120);

/** After canary_bob's reply: rule glued to the prompt (autowrap). Through end of transcript. */
const BOB_TURN_END =
  'End\u001b[K\u001b[34;6H\u001b[K\u001b[38;2;153;153;153m\u000d\u000a' +
  '✻\u001b[1CCogitated for 2s · done 3:13 PM\u001b[m\u000d\u000a' +
  '\u001b[K\u001b[38;2;136;136;136m\u000d\u000a' +
  RULE + '\u001b[m> \u001b[K\u001b[38;2;136;136;136m\u000d\u000a' +
  RULE + '\u001b[38;2;153;153;153m\u001b[40;3Hpaste\u001b[1Cagain\u001b[1Cto\u001b[1Cexpand\u001b[m\u000d\u000a' +
  '\u001b[37;3H\u001b[?25h\u001b[?25l\u001b[38;2;255;107;128m\u001b[39;3H⏵⏵ don\'t ask on \u001b[38;2;153;153;153m(shift+tab to cycle) · ← for agents\u001b[37;3H\u001b[?25h\u001b[m';

/** After canary_alice's reply, same session: rule, CRLF, prompt. Up to bob's paste arriving. */
const ALICE_TURN_END =
  'End\u000d\u000a' +
  '\u001b[K\u001b[38;2;153;153;153m\u000d\u000a' +
  '✻ Cogitated for 4s · done 3:13 PM\u001b[m\u000d\u000a' +
  '\u001b[K\u001b[38;2;136;136;136m\u000d\u000a' +
  RULE + '\u001b[m\u000d\u000a' +
  '> \u001b[38;2;136;136;136m\u000d\u000a' +
  RULE + '\u001b[38;2;153;153;153m\u001b[30;3Hpaste\u001b[1Cagain\u001b[1Cto\u001b[1Cexpand\u001b[28;3H\u001b[?25h\u001b[m';

const GLUED = RULE + '\u001b[m> ';

describe('a full-width box rule ends its row even without a line break (live v2.1.289, 2026-10-04)', () => {
  it('RED today: the live repaint after canary_bob reads as a fresh empty input', () => {
    expect(BOB_TURN_END).toContain(GLUED);
    expect(cliReadiness(BOB_TURN_END)).toEqual({ state: 'ready' });
  });

  it('green control: the same session painted alice\'s box with a CRLF and it reads ready', () => {
    expect(cliReadiness(ALICE_TURN_END)).toEqual({ state: 'ready' });
  });

  it('green control: inserting only a CRLF between the rule and the prompt makes bob\'s bytes ready', () => {
    const withBreak = BOB_TURN_END.replace(GLUED, RULE + '\u001b[m\u000d\u000a> ');
    expect(withBreak).not.toBe(BOB_TURN_END);
    expect(cliReadiness(withBreak)).toEqual({ state: 'ready' });
  });

  it('guard (green, must stay green): a rule one column short of the width does not wrap, so it is not a box', () => {
    const short = BOB_TURN_END.replaceAll(GLUED, '─'.repeat(119) + '\u001b[m> ');
    expect(short).not.toBe(BOB_TURN_END);
    expect(cliReadiness(short).state).not.toBe('ready');
  });
});
