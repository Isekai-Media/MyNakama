/**
 * The page's wait for the shell. The desktop shell starts the
 * daemon off its main thread, so the window shows index.html's logo at once; the page asks the shell's `shell_start`
 * until it says ready (then the app mounts) or failed (then the logo says so). A page with no shell to ask (a browser,
 * OBS, an older shell) never waits.
 */
export interface ShellReply { state: 'starting' | 'ready' | 'failed'; reason?: string | null; elapsedMs?: number }
type StartOutcome = { state: 'ready' } | { state: 'failed'; reason: string };
/** One ask of the shell; null when there is no shell to ask. */
export type ShellAsk = () => Promise<ShellReply | null>;

/** How often the page asks. */
const BOOT_POLL_MS = 100;
/**
 * The stated time: past it, the logo stops and the page says the start is slow (the shell's own deadline for the
 * daemon is 60 s, after which it says failed). A cold start measured 12.5 s on the packaged build (2026-12-07).
 */
export const BOOT_STALL_MS = 20_000;
const NO_REASON = 'The start gave no reason.';

export async function waitForShell(
  ask: ShellAsk,
  opts: { onStall?: () => void; now?: () => number; sleep?: (ms: number) => Promise<void>; pollMs?: number; stallMs?: number } = {},
): Promise<StartOutcome> {
  const now = opts.now ?? (() => Date.now());
  const sleep = opts.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
  const pollMs = opts.pollMs ?? BOOT_POLL_MS, stallMs = opts.stallMs ?? BOOT_STALL_MS;
  const began = now();
  let stalled = false;
  for (;;) {
    let reply: ShellReply | null;
    try { reply = await ask(); } catch { reply = null; }
    if (!reply || reply.state === 'ready') return { state: 'ready' };
    if (reply.state === 'failed') return { state: 'failed', reason: reply.reason?.trim() || NO_REASON };
    // The shell's clock runs from the app's start; the page's from its own load. The longer one is the wait.
    const waited = Math.max(now() - began, reply.elapsedMs ?? 0);
    if (!stalled && waited >= stallMs) { stalled = true; opts.onStall?.(); }
    await sleep(pollMs);
  }
}
