/**
 * Codex waiting out its servers' 429, read off its own screen. The
 * screens below are MEASURED: Codex 0.172.0 in Nakama's own terminal (NativeConversationTerminal, 120×24) on the
 * conversation launch line, against a local mock provider that answered 429 then a short answer.
 * Copied verbatim from the captures, trailing spaces trimmed, the banner rows shortened.
 * NOT LIVE PROOF: these pins prove the reading of rows a MOCK provider made Codex paint.
 * A real 0.172.0 429 (the Responses WebSocket) paints nothing at all while it waits (serverWait.ts, THE LIVE LIMIT).
 */
import { describe, expect, it } from 'vitest';
import { codexServerWait } from './serverWait.js';
import { isServerBusyLine, serverBusyLine, serverRefusalLine } from '../../conversation/refusal.js';

const BANNER = '  >_ OpenAI Codex (v0.172.0)\n     ~\\AppData\\Local\\Temp\\nakama-429-probe\\cwd\n  /review - review any changes and find issues';
const FOOT = '› Ask Codex to do anything\n  GPT-6.1-Sol low\n  ← for agents · ? for shortcuts                                                               ⚠ 1 warning · f2 to view';
const turn = (...rows: string[]): string => [BANNER, '› Say hello.', ...rows, FOOT].join('\n');

/** Painted at the retry's first second, held until the next try (2.9 s, 22.4 s, 42.2 s, 62.3 s in the run). */
const RETRYING = turn('Server is busy, reconnecting 2/5 (20s • esc to interrupt)', '  └ Exceeded retry limit, last status: 429 Too Many Requests, request id: mock-3');
/** Between tries. */
const WORKING = turn('Working (30s • esc to interrupt)');
/** After the fifth retry. */
const GAVE_UP = turn('■ exceeded retry limit, last status: 429 Too Many Requests, request id: mock-11');
const ANSWERED = turn('• mock answer', '  Worked for 1m 20s • 12:16 AM');

describe('codexServerWait: the rows directly above the composer, as measured', () => {
  it('RED: a retry row with its 429 detail is the wait, with its try and count', () => {
    expect(codexServerWait(RETRYING)).toEqual({ attempt: 2, of: 5 });
    expect(codexServerWait(turn('Server is busy, reconnecting 4/5 (1m 00s • esc to interrupt)', '  └ Exceeded retry limit, last status: 429 Too Many Requests, request id: mock-6')))
      .toEqual({ attempt: 4, of: 5 });
  });

  it('RED: a 429 detail wrapped over a further row (a long request id) is still the wait', () => {
    expect(codexServerWait(turn('Server is busy, reconnecting 1/5 (0s • esc to interrupt)',
      '  └ Exceeded retry limit, last status: 429 Too Many Requests, request id: 2f6a1c0e-9b7d-4e21-8a3f-5c4d2b1e0f9a-req-77',
      '    0b7c'))).toEqual({ attempt: 1, of: 5 });
  });

  it('RED: the give-up row is "gave-up"', () => {
    expect(codexServerWait(GAVE_UP)).toBe('gave-up');
  });

  it('between tries, an answer, an idle screen or no composer: nothing', () => {
    for (const screen of [WORKING, ANSWERED, [BANNER, FOOT].join('\n'), 'Server is busy, reconnecting 1/5 (0s • esc to interrupt)', '']) {
      expect(codexServerWait(screen)).toBeUndefined();
    }
  });

  it('a retry with no 429 in its detail is not this wait (a dropped stream, a 5xx)', () => {
    expect(codexServerWait(turn('Server is busy, reconnecting 1/5 (0s • esc to interrupt)', '  └ stream disconnected before completion'))).toBeUndefined();
    expect(codexServerWait(turn('■ exceeded retry limit, last status: 503 Service Unavailable'))).toBeUndefined();
  });

  it('the same words anywhere but directly above the composer are what chat said or the model wrote: never read', () => {
    const said = '› Server is busy, reconnecting 1/5 (0s • esc to interrupt)\n  └ Exceeded retry limit, last status: 429 Too Many Requests';
    // In the history, with the turn working under it.
    expect(codexServerWait([BANNER, said, 'Working (3s • esc to interrupt)', FOOT].join('\n'))).toBeUndefined();
    // In an answer the model wrote, above its own status row.
    expect(codexServerWait(turn('• Server is busy, reconnecting 1/5 (0s • esc to interrupt)', '  └ Exceeded retry limit, last status: 429 Too Many Requests', 'Working (3s • esc to interrupt)'))).toBeUndefined();
    expect(codexServerWait(turn('• ■ exceeded retry limit, last status: 429 Too Many Requests'))).toBeUndefined();
    // In the composer itself, typed.
    expect(codexServerWait([BANNER, '› Server is busy, reconnecting 1/5 (0s • esc to interrupt)', '  GPT-6.1-Sol low'].join('\n'))).toBeUndefined();
  });
});

describe('the plain line (refusal.ts)', () => {
  it('says busy or out of usage and try again, is told apart from every other failure, and never says the warm-up did not finish', () => {
    const line = serverBusyLine('Codex');
    expect(line).toMatch(/^Codex is busy or out of usage right now: .*429 Too Many Requests.* Try again in a few minutes\.$/);
    expect(line).not.toMatch(/warm-up|did not finish/i);
    expect(isServerBusyLine(line)).toBe(true);
    for (const other of ['the CLI did not reply in time', 'Safety stop: x', 'Codex is busy', serverRefusalLine('Codex', 'throttled'), undefined]) expect(isServerBusyLine(other)).toBe(false);
  });
});
