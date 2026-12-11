import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatChatPrompt, injectPrompt, SUBMIT_CONFIRM_WAIT_MS } from './inject.js';
import { cliReadiness, inputBlock } from './readiness.js';

/**
 * Pins that the first-submit cure fires its one extra Enter live, though Claude Code paints the swallowed paste
 * IN PLACE, not as a redrawn box.
 *
 * Live, v2.1.289, a dev daemon on the cure (pid 26944): a named line injected 1–102 ms after
 * the first ready read stalled 5 of 5 (`+5 lines`, `persona_submit_unconfirmed` after 5.1 s, the
 * second viewer skipped `persona_turn_unsettled`). From 360 ms on, 7 of 7 were answered.
 *  - The read-loop wait can't help: the CLI emits ESC[?2004h during start-up, BEFORE the first
 *    ready box (bytes 133 and 187 vs 665 in tovar-16-24-50.log), so it is already satisfied.
 *  - The recovery can't see the paste: the CLI writes `[Pasted text #1 +5 lines]` into the box row
 *    with cursor addressing (ESC[8;3H) and no border redraw. The whole screen still reads `ready`
 *    (the start-up box with its "Try" hint), so holdsOwnPaste() is false and no extra Enter is sent;
 *    the fresh slice has no box, so no receipt either.
 *  - Sending exactly one extra Enter once the placeholder shows submits it live (2 of 2 trials,
 *    both viewers answered). This pin asks for exactly that.
 * The existing firstSubmit.test.ts double paints the placeholder as a full box(), which is why it
 * is green; this one replays the live bytes.
 *
 * Fixture: __fixtures__/claude-v2.1.289-first-paste-in-place.live.json, byte for byte from
 * ~/.nakama/sessions/2026-10-04/tovar-16-28-27.log (a probe session: A start-up through the
 * first ready box, B the in-place placeholder paint, C after one extra Enter through the first
 * accepted turn surface). No account names or absolute paths.
 */
const live = JSON.parse(readFileSync(fileURLToPath(
  new URL('./__fixtures__/claude-v2.1.289-first-paste-in-place.live.json', import.meta.url)), 'utf8')) as {
  startupReady: string; placeholderInPlace: string; submittedTurn: string;
};

// The live line, through the product's own prompt builder.
const prompt = formatChatPrompt({
  username: 't5_first', displayName: 't5_first', platform: 'twitch',
  message: '@tovar what is two plus two?', maxChars: 383,
});

afterEach(() => vi.useRealTimers());

/** The CLI as measured: reading input already (the 2004h is in the start-up bytes), it swallows the
 * first Enter into the paste and paints the placeholder in place; only a second Enter submits. */
function liveCli(placeholder = live.placeholderInPlace) {
  let output = live.startupReady;
  let enters = 0;
  const target = {
    id: 'tovar',
    inputBlock: (pending?: string) => inputBlock({ state: 'running', readiness: cliReadiness(output, 120) }, pending),
    observeInput: (after?: number) => ({
      session: 1, offset: output.length, inputReady: true,
      readiness: cliReadiness(after === undefined ? output : output.slice(after), 120),
    }),
    write: vi.fn((data: string) => {
      if (data !== '\r') return;
      enters++;
      if (enters === 1) output += placeholder;
      else if (enters === 2) output += live.submittedTurn;
    }),
  };
  return { target, get enters() { return enters; } };
}

async function run(t: ReturnType<typeof liveCli>) {
  vi.useFakeTimers();
  let error: unknown;
  let confirmed = false;
  const done = injectPrompt(t.target, prompt).then(() => { confirmed = true; }, (e) => { error = e; });
  await vi.advanceTimersByTimeAsync(SUBMIT_CONFIRM_WAIT_MS + 2_000);
  await done;
  return { confirmed, error };
}

describe('a first paste the CLI paints in place still gets its one extra Enter (live v2.1.289)', () => {
  it('fixture sanity: the live placeholder is our own paste at newline count + 1', () => {
    const newlines = prompt.split('\n').length - 1;
    expect(live.placeholderInPlace).toContain(`[Pasted text #1 +${newlines + 1} lines]`);
    expect(live.startupReady).toContain('\u001b[?2004h'); // the read-loop signal precedes the box
  });

  it('RED today: the swallowed first Enter is recovered with exactly one more Enter, and the submit is confirmed', async () => {
    const t = liveCli();
    const { confirmed, error } = await run(t);
    expect(error).toBeUndefined();
    expect(confirmed).toBe(true);
    expect(t.enters).toBe(2);
  });

  it('guard (green, must stay green): an in-place placeholder that is not our line count never earns an extra Enter', async () => {
    const foreign = live.placeholderInPlace.replace('+5 lines', '+9 lines');
    expect(foreign).not.toBe(live.placeholderInPlace);
    const t = liveCli(foreign);
    const { confirmed, error } = await run(t);
    expect(confirmed).toBe(false);
    expect(String(error)).toMatch(/persona_submit_unconfirmed/);
    expect(t.enters).toBe(1);
  });
});
