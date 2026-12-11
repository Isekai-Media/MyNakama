/**
 * A submit the CLI took is never failed on the screen's first look. Live: the data CLI recorded notes job
 * 2's prompt at 13:28:31.204 and answered it at
 * 13:28:32.815, while the pool had already failed the turn at .228: the first poll after the Enter met a screen that
 * was repainting into the turn before the record had the row, and threw `persona_submit_unconfirmed` without waiting
 * for the receipt that landed a moment later. The answer was thrown away.
 *
 * Ruling: the wait covers that repaint ONLY. A trust question, a review
 * banner or foreign content after the Enter fails on the poll that sees it, and a caller's own "turn ended" throws at
 * once: a turn its caller gave up on is never confirmed.
 */
import { describe, expect, it, vi } from 'vitest';
import type { CliReadiness } from './readiness.js';
import { injectPrompt } from './inject.js';

type Verdict = 'pending' | 'match' | 'mismatch';

const REPAINTING: CliReadiness = { state: 'starting', reason: 'not_ready', detail: 'repainting' };
const TRUST: CliReadiness = { state: 'blocked', reason: 'workspace_trust', detail: 'a trust question is on screen' };

/** A target whose surface is fine until the Enter, then shows `after` (with the caller's `block` reason). */
function afterEnter(verdicts: Verdict[], after: CliReadiness, block: string) {
  let entered = false;
  const confirmSubmit = vi.fn();
  const verify = vi.fn(async () => verdicts.length > 1 ? verdicts.shift()! : verdicts[0]!);
  const target = {
    id: 'dragon.data',
    write: (d: string) => { if (d === '\r') entered = true; },
    inputBlock: () => (entered ? block : undefined),
    observeInput: () => ({
      session: 1, offset: 1, inputReady: true, confirmSubmit,
      readiness: entered ? after : { state: 'ready' as const },
      receipt: { checkpoint: async () => 0, verify },
    }),
  };
  return { target, confirmSubmit, verify };
}

/** Settles within `ms`, or reads as still waiting: a failure that waits for the 5 s deadline is too late. */
const within = <T>(p: Promise<T>, ms: number): Promise<T | 'still waiting'> =>
  Promise.race([p, new Promise<'still waiting'>((r) => setTimeout(() => r('still waiting'), ms))]);

describe('a submit with a receipt waits for the receipt through a repaint, and only a repaint', () => {
  it('a receipt that lands one poll after a repainting screen confirms the turn', async () => {
    const { target, confirmSubmit, verify } = afterEnter(['pending', 'match'], REPAINTING, 'not_ready: the CLI is repainting');
    await expect(injectPrompt(target, 'a notes job', { delayMs: 0 })).resolves.toBeUndefined();
    expect(verify).toHaveBeenCalledTimes(2);
    expect(confirmSubmit).toHaveBeenCalledTimes(1);
  });

  it('a trust question that appears after the Enter fails on the poll that sees it, with its reason', async () => {
    const { target, confirmSubmit, verify } = afterEnter(['pending', 'match'], TRUST, 'workspace_trust: a trust question is on screen');
    const outcome = await within(injectPrompt(target, 'a notes job', { delayMs: 0 }).then(() => 'confirmed', (e: Error) => e.message), 1_000);
    expect(outcome).toMatch(/^persona_submit_unconfirmed: workspace_trust/);
    expect(verify).toHaveBeenCalledTimes(1);
    expect(confirmSubmit).not.toHaveBeenCalled();
  });

  it("the caller's own \"turn ended\" throws at once, mid-repaint, and the turn is never confirmed", async () => {
    const { target, confirmSubmit, verify } = afterEnter(['pending', 'match'], REPAINTING, 'persona_input_not_ready: turn ended');
    const outcome = await within(injectPrompt(target, 'a notes job', { delayMs: 0 }).then(() => 'confirmed', (e: Error) => e.message), 1_000);
    expect(outcome).toBe('persona_submit_unconfirmed: persona_input_not_ready: turn ended');
    expect(verify).toHaveBeenCalledTimes(1);
    expect(confirmSubmit).not.toHaveBeenCalled();
  });

  it('a mismatched receipt after a repainting screen still suppresses the answer', async () => {
    const { target, confirmSubmit } = afterEnter(['pending', 'mismatch'], REPAINTING, 'not_ready: the CLI is repainting');
    await expect(injectPrompt(target, 'a notes job', { delayMs: 0 })).rejects.toThrow('persona_input_mismatch');
    expect(confirmSubmit).not.toHaveBeenCalled();
  });
});
