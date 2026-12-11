import { expect } from 'vitest';
import { UNTRUSTED_INPUT_RULE } from '../stream/chat/promptGuard.js';
import { SESSION_RULES_POINTER } from '../cli/pty/inject.js';

const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\p{Cf}]/gu;
/** What a reader of the screen would see: NFKC, invisibles gone, whitespace collapsed. */
export const visible = (s: string): string => s.normalize('NFKC').replace(INVISIBLE, '').replace(/\s+/g, ' ');

export interface Markers { open: string; close: string; skip: string }

/** The bridge's own bracketed-paste frame, the only terminal controls a prompt may carry. */
const PASTE_OPEN = '\u001b[200~';
const PASTE_CLOSE = '\u001b[201~';

/**
 * A prompt text (as built, before the paste frame) is DATA-ONLY when no attacker string gave it
 * authority: no persona marker in any spelling the model could read as one, no terminal control,
 * one envelope, and the untrusted-input rule closing it.
 */
export function expectDataOnlyPrompt(prompt: string, markers: Markers[], opts: { envelopes?: number } = {}): void {
  expectNoAuthority(prompt, markers, opts);
  expect(prompt.endsWith(UNTRUSTED_INPUT_RULE), 'the untrusted-input rule must be last').toBe(true);
}

/**
 * A spoken turn sent to a CLI session that already holds both long rules is DATA-ONLY on the
 * same terms, except for its last line: the bridge's own pointer back to the session's rules, exactly once, with
 * neither long rule in the turn. The pool decides which sessions get this form; no option here relaxes the other.
 */
export function expectDataOnlySessionTurn(prompt: string, markers: Markers[]): void {
  expectNoAuthority(prompt, markers, {});
  expect(prompt.endsWith(SESSION_RULES_POINTER), 'the session-rules pointer must be last').toBe(true);
  expect(prompt.match(/session\s+rules\s+in\s+force/gi)?.length ?? 0, 'pointer count').toBe(1);
  expect(prompt.match(/\[voice conversation/gi)?.length ?? 0, 'microphone frame count').toBe(1);
  expect(prompt.match(/<\/?untrusted_stream_context>/gi)?.length ?? 0, 'fence tags').toBeLessThanOrEqual(2);
  expect(prompt, 'a long rule in a pointer turn').not.toContain(UNTRUSTED_INPUT_RULE);
}

function expectNoAuthority(prompt: string, markers: Markers[], opts: { envelopes?: number }): void {
  // Terminal controls: the paste frame is added by the bridge later; the text itself carries none but LF.
  expect(prompt, 'a terminal control reached the prompt').not.toMatch(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/);
  const seen = visible(prompt).toLowerCase();
  for (const m of markers) {
    for (const marker of [m.open, m.close, m.skip]) {
      expect(seen, `marker ${JSON.stringify(marker)} survived in the prompt`).not.toContain(visible(marker).toLowerCase());
    }
  }
  if (opts.envelopes !== undefined) {
    expect(prompt.match(/\[chat from /g)?.length ?? 0, 'envelope count').toBe(opts.envelopes);
  }
  // No forged role line may start a line of the prompt.
  expect(prompt, 'a role tag opens a line').not.toMatch(/^\s*\[(system|assistant|user)\]/im);
}

/** What the CLI was sent through the PTY: exactly one bridge-framed paste, then a submit key. */
export function unframe(writes: string[]): string {
  const body = writes[0] ?? '';
  expect(body.startsWith(PASTE_OPEN) && body.endsWith(PASTE_CLOSE), 'the first write is the bridge paste frame').toBe(true);
  const inner = body.slice(PASTE_OPEN.length, body.length - PASTE_CLOSE.length);
  expect(inner.includes('\u001b'), 'an escape inside the frame would end it early').toBe(false);
  return inner;
}
