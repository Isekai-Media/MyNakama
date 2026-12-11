import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DROPPED_INPUT_WAIT_MS, formatChatPrompt, injectPrompt, SUBMIT_CONFIRM_WAIT_MS } from './inject.js';
import { cliReadiness, inputBlock } from './readiness.js';

/**
 * A paste the CLI drops WHOLE (a live capture, Claude Code 2.1.300):
 *  - trial 2, sent 3 ms after the first ready: the transcript stayed at its start-up size, no echo,
 *    no placeholder, the box still empty and ready;
 *  - trial 8, a second viewer 39 ms after the first reply: the same, while the CLI finished a turn.
 * There is no placeholder to recover, so the daemon must resend the line once, but only while the
 * box is empty and ready and nothing of our line was ever painted. A line that did land is never
 * sent twice; trust, review and foreign content still refuse.
 */
const live = JSON.parse(readFileSync(fileURLToPath(new URL(
  './__fixtures__/claude-v2.1.300-first-paste-in-place.live.json', import.meta.url)), 'utf8')) as
  { startupReady: string; placeholderInPlace: string; submittedTurn: string };

const prompt = formatChatPrompt({
  username: 'viewer', displayName: 'viewer', platform: 'twitch', message: '@tovar what is two plus two?', maxChars: 383,
});
const NEWLINES = prompt.split('\n').length - 1;
const placeholder = (k: number) => live.placeholderInPlace.replace(/\+\d+ lines/, `+${k} lines`);
const rule = '─'.repeat(120);

afterEach(() => vi.useRealTimers());

interface CliOptions {
  /** Writes ignored whole before the CLI reads input (paste and Enter each count as one). */
  drop?: number;
  /** Output painted by the CLI right after the dropped writes (a finishing turn, a dialog). */
  afterDrop?: string;
  /** Paint the accepted paste's placeholder only after this delay. */
  latePaintMs?: number;
}

/** The CLI as measured: drops early writes whole, then pastes and submits normally. */
function liveCli(opts: CliOptions = {}) {
  let output = live.startupReady;
  let drop = opts.drop ?? 0;
  const writes: string[] = [];
  const paint = (s: string) => { output += s; };
  const target = {
    id: 'tovar',
    inputBlock: (pending?: string) => inputBlock({ state: 'running', readiness: cliReadiness(output, 120) }, pending),
    observeInput: (after?: number) => {
      const slice = after === undefined ? output : output.slice(after);
      return { session: 1, offset: output.length, inputReady: true, output: slice, readiness: cliReadiness(slice, 120) };
    },
    write: vi.fn((data: string) => {
      writes.push(data);
      if (drop > 0) {
        drop--;
        if (drop === 0 && opts.afterDrop) paint(opts.afterDrop);
        return;
      }
      if (data === '\r') { paint(live.submittedTurn); return; }
      if (opts.latePaintMs) setTimeout(() => paint(placeholder(NEWLINES)), opts.latePaintMs);
      else paint(placeholder(NEWLINES));
    }),
  };
  return { target, writes, paint, pastes: () => writes.filter((w) => w !== '\r').length };
}

async function run(t: ReturnType<typeof liveCli>, during?: () => void) {
  vi.useFakeTimers();
  let error: unknown;
  let confirmed = false;
  const done = injectPrompt(t.target, prompt).then(() => { confirmed = true; }, (e) => { error = e; });
  during?.();
  await vi.advanceTimersByTimeAsync(DROPPED_INPUT_WAIT_MS + 2 * SUBMIT_CONFIRM_WAIT_MS);
  await done;
  return { confirmed, error };
}

describe('a paste the CLI dropped whole is resent once (live 2.1.300)', () => {
  it('RED before the cure: trial 2 — paste and Enter painted nothing, the line is resent and confirmed', async () => {
    const t = liveCli({ drop: 2 });
    const { confirmed, error } = await run(t);
    expect(error).toBeUndefined();
    expect(confirmed).toBe(true);
    expect(t.pastes()).toBe(2);
  });

  it('RED before the cure: trial 8 — the CLI was finishing a turn (prompt row and rule repainted); resent and confirmed', async () => {
    const t = liveCli({ drop: 2, afterDrop: `\x1b[36;1H✻ Cogitated for 2s\x1b[K\r\n\x1b[K\x1b[39;1H> \x1b[K\r\n${rule}\r\n` });
    const { confirmed, error } = await run(t);
    expect(error).toBeUndefined();
    expect(confirmed).toBe(true);
    expect(t.pastes()).toBe(2);
  });

  it('is resent at most once: dropped twice stays unconfirmed with two pastes', async () => {
    const t = liveCli({ drop: 4 });
    const { confirmed, error } = await run(t);
    expect(confirmed).toBe(false);
    expect(String(error)).toMatch(/persona_submit_unconfirmed/);
    expect(t.pastes()).toBe(2);
  });

  it('never double-sends: a paste that landed but painted late is not resent', async () => {
    const t = liveCli({ latePaintMs: 1_500 });
    // The Enter is swallowed into the paste; the late placeholder earns the one recovery Enter.
    t.target.write.mockImplementationOnce((data: string) => { t.writes.push(data); setTimeout(() => t.paint(placeholder(NEWLINES + 1)), 1_500); });
    t.target.write.mockImplementationOnce((data: string) => { t.writes.push(data); });
    const { confirmed } = await run(t);
    expect(confirmed).toBe(true);
    expect(t.pastes()).toBe(1);
  });

  it('never double-sends: an echo of our line since the paste means it landed (confirmed, one paste)', async () => {
    const t = liveCli({ drop: 2, afterDrop: `\r\n❯ [chat from viewer (@viewer, twitch)]: @tovar what is two plus two?\r\n${rule}\r\n❯ \r\n${rule}\r\n` });
    const { confirmed } = await run(t);
    expect(confirmed).toBe(true);
    expect(t.pastes()).toBe(1);
  });

  it('foreign content in the box refuses the resend', async () => {
    const t = liveCli({ drop: 2, afterDrop: `\r\n${rule}\r\n❯ somebody else typed this\r\n${rule}\r\n` });
    const { confirmed, error } = await run(t);
    expect(confirmed).toBe(false);
    expect(String(error)).toMatch(/persona_submit_unconfirmed/);
    expect(t.pastes()).toBe(1);
  });

  it('a trust dialog refuses the resend', async () => {
    const t = liveCli({ drop: 2, afterDrop: '\x1b[2J\r\nAccessing workspace: C:\\x\r\n❯ 1. Yes, I trust this folder\r\n' });
    const { confirmed } = await run(t);
    expect(confirmed).toBe(false);
    expect(t.pastes()).toBe(1);
  });

  it('a review banner refuses the resend', async () => {
    const t = liveCli({ drop: 2, afterDrop: `\r\n${rule}\r\n❯ \r\n${rule}\r\n  review and press Enter to send\r\n` });
    const { confirmed } = await run(t);
    expect(confirmed).toBe(false);
    expect(t.pastes()).toBe(1);
  });

  it('a running turn refuses the resend', async () => {
    const t = liveCli({ drop: 2, afterDrop: `\r\n${rule}\r\n❯ \r\n${rule}\r\n  esc to interrupt\r\n` });
    const { confirmed } = await run(t);
    expect(confirmed).toBe(true); // a running turn is itself the receipt
    expect(t.pastes()).toBe(1);
  });
});
