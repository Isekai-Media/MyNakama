import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatChatPrompt, injectPrompt, SUBMIT_CONFIRM_WAIT_MS } from './inject.js';
import { cliReadiness, inputBlock } from './readiness.js';

/**
 * Every Claude Code version we have caught swallowing the first Enter, replayed byte for byte
 * through the real injectPrompt. A new CLI version is one more fixture name here.
 *  - 2.1.289: the first capture (its own pin, firstSubmitInPlace.test.ts, stays unedited).
 *  - 2.1.300: a second probe, pasted 0 ms after the first ready read. Same shape:
 *    the placeholder is painted in place by cursor addressing, no border redraw, at count + 1.
 */
const LIVE_VERSIONS = ['2.1.289', '2.1.300'] as const;

interface LiveFirstPaste { startupReady: string; placeholderInPlace: string; submittedTurn: string }
const load = (version: string) => JSON.parse(readFileSync(fileURLToPath(new URL(
  `./__fixtures__/claude-v${version}-first-paste-in-place.live.json`, import.meta.url)), 'utf8')) as LiveFirstPaste;

const prompt = formatChatPrompt({
  username: 'viewer', displayName: 'viewer', platform: 'twitch', message: '@tovar what is two plus two?', maxChars: 383,
});
const NEWLINES = prompt.split('\n').length - 1;

afterEach(() => vi.useRealTimers());

/** The CLI as measured: the first Enter joins the paste and paints the placeholder; the next submits. */
function liveCli(live: LiveFirstPaste, placeholder = live.placeholderInPlace) {
  let output = live.startupReady;
  let enters = 0;
  const target = {
    id: 'tovar',
    inputBlock: (pending?: string) => inputBlock({ state: 'running', readiness: cliReadiness(output, 120) }, pending),
    observeInput: (after?: number) => {
      const slice = after === undefined ? output : output.slice(after);
      return { session: 1, offset: output.length, inputReady: true, output: slice, readiness: cliReadiness(slice, 120) };
    },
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

describe.each(LIVE_VERSIONS)('Claude Code %s: a swallowed first Enter is recovered once', (version) => {
  const live = load(version);

  it('fixture sanity: ready start-up, our own in-place placeholder at count + 1, no box redraw', () => {
    expect(cliReadiness(live.startupReady, 120).state).toBe('ready');
    expect(live.placeholderInPlace).toContain(`[Pasted text #1 +${NEWLINES + 1} lines]`);
    expect(live.placeholderInPlace).not.toContain('─');
    expect(cliReadiness(live.startupReady + live.placeholderInPlace, 120).state).toBe('ready');
  });

  it('sends exactly one more Enter and confirms the submit', async () => {
    const t = liveCli(live);
    const { confirmed, error } = await run(t);
    expect(error).toBeUndefined();
    expect(confirmed).toBe(true);
    expect(t.enters).toBe(2);
  });

  it('a placeholder at a foreign line count never earns an extra Enter', async () => {
    const t = liveCli(live, live.placeholderInPlace.replace(`+${NEWLINES + 1} lines`, '+9 lines'));
    const { confirmed, error } = await run(t);
    expect(confirmed).toBe(false);
    expect(String(error)).toMatch(/persona_submit_unconfirmed/);
    expect(t.enters).toBe(1);
  });
});
