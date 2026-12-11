/**
 * The page's wait for the shell: the app mounts when the shell
 * says the daemon is ready, the page says so plainly at the stall time, a failure is final, and a page with no shell
 * (a browser, OBS, an older shell) never waits.
 */
import { describe, expect, it } from 'vitest';
import { BOOT_STALL_MS, waitForShell, type ShellReply } from './startGate.ts';

/** A shell that answers from a script of replies, one per ask, on a clock the test moves. */
function scripted(replies: (ShellReply | null)[], stepMs = 100) {
  let t = 0, i = 0;
  const asks: number[] = [];
  return {
    asks,
    ask: async () => { asks.push(t); return replies[Math.min(i++, replies.length - 1)] ?? null; },
    now: () => t,
    sleep: async (ms: number) => { t += ms || stepMs; },
  };
}
const starting = (elapsedMs?: number): ShellReply => ({ state: 'starting', reason: null, elapsedMs });

describe('waitForShell', () => {
  it('no shell (a browser, OBS): ready at once, one ask', async () => {
    const s = scripted([null]);
    expect(await waitForShell(s.ask, s)).toEqual({ state: 'ready' });
    expect(s.asks).toHaveLength(1);
  });

  it('starting, then ready: resolves ready, no stall said', async () => {
    const s = scripted([starting(), starting(), { state: 'ready', reason: null }]);
    let stalls = 0;
    expect(await waitForShell(s.ask, { ...s, onStall: () => stalls++ })).toEqual({ state: 'ready' });
    expect(s.asks).toHaveLength(3);
    expect(stalls).toBe(0);
  });

  it('a failure is final and carries the shell`s reason', async () => {
    const s = scripted([starting(), { state: 'failed', reason: 'Bundled daemon exited before becoming healthy' }, { state: 'ready', reason: null }]);
    expect(await waitForShell(s.ask, s)).toEqual({ state: 'failed', reason: 'Bundled daemon exited before becoming healthy' });
  });

  it('a failure with no reason still has words', async () => {
    const s = scripted([{ state: 'failed', reason: null }]);
    const r = await waitForShell(s.ask, s);
    expect(r.state).toBe('failed');
    expect(r.state === 'failed' && r.reason.length).toBeGreaterThan(0);
  });

  it('past the stall time it says so ONCE and keeps waiting for the shell`s word', async () => {
    const replies: ShellReply[] = Array.from({ length: (BOOT_STALL_MS / 100) + 50 }, () => starting());
    replies.push({ state: 'ready', reason: null });
    const s = scripted(replies);
    const said: number[] = [];
    expect(await waitForShell(s.ask, { ...s, onStall: () => said.push(s.now()) })).toEqual({ state: 'ready' });
    expect(said).toHaveLength(1);
    expect(said[0]).toBeGreaterThanOrEqual(BOOT_STALL_MS);
    expect(said[0]).toBeLessThan(BOOT_STALL_MS + 500);
  });

  it('the shell`s own clock counts (time since the app started, not since the page did)', async () => {
    const s = scripted([starting(BOOT_STALL_MS + 1), { state: 'ready', reason: null }]);
    let stalls = 0;
    await waitForShell(s.ask, { ...s, onStall: () => stalls++ });
    expect(stalls).toBe(1);
  });

  it('an ask that throws is a page with no shell: ready', async () => {
    const s = scripted([]);
    expect(await waitForShell(async () => { throw new Error('command shell_start not found'); }, s)).toEqual({ state: 'ready' });
  });

  it('the stall time is stated and short of the shell`s own 60 s deadline', () => {
    expect(BOOT_STALL_MS).toBeGreaterThan(0);
    expect(BOOT_STALL_MS).toBeLessThan(60_000);
  });
});
