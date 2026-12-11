/**
 * The Memory section's live refresh: a read of the memory file on a timer, never the WebSocket, so the page shows
 * what was SAVED. It runs only while the page is visible: hidden, no read is made and no timer waits.
 */

/** How often the page asks for the rows saved since the newest one it holds. */
export const MEMORY_POLL_MS = 2000;

/** The part of `document` the poll reads. */
export interface VisibilitySource {
  visibilityState: string;
  addEventListener(type: 'visibilitychange', fn: () => void): void;
  removeEventListener(type: 'visibilitychange', fn: () => void): void;
}

/**
 * Call `tick` every `everyMs` while `doc` is visible; one read at a time (a slow read is never doubled); a failed
 * read is tried again on the next turn. Coming back to the page asks at once. Returns the stop.
 */
export function pollWhileVisible(doc: VisibilitySource, tick: () => Promise<unknown>, everyMs: number = MEMORY_POLL_MS): () => void {
  let stopped = false;
  let running = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const visible = (): boolean => doc.visibilityState !== 'hidden';
  const arm = (): void => { if (!stopped && visible() && timer === undefined) timer = setTimeout(() => void run(), everyMs); };
  const run = async (): Promise<void> => {
    timer = undefined;
    if (stopped || running || !visible()) return;
    running = true;
    try { await tick(); } catch { /* the next turn asks again */ } finally { running = false; arm(); }
  };
  const onChange = (): void => {
    if (stopped) return;
    if (!visible()) { clearTimeout(timer); timer = undefined; return; }
    if (timer === undefined && !running) void run();
  };
  doc.addEventListener('visibilitychange', onChange);
  arm();
  return () => {
    stopped = true;
    clearTimeout(timer);
    timer = undefined;
    doc.removeEventListener('visibilitychange', onChange);
  };
}
