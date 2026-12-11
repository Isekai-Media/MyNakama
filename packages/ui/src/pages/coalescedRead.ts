/**
 * One coalesced reader (review finding 9, the overlay's marks reads): at most one read in flight and at most one refresh
 * pending behind it, however often `request` is called. Each read owns a monotonic number; an answer older than the
 * newest one applied is dropped, so a slow old answer never undoes a newer one. A read still open after `timeoutMs` is
 * aborted and given up, which lets the pending refresh run. `dispose` aborts the read in flight and applies nothing more.
 */
interface CoalescedRead {
  request: () => void;
  dispose: () => void;
}

export function coalescedRead<T>(read: (signal: AbortSignal) => Promise<T>, apply: (value: T) => void, timeoutMs: number): CoalescedRead {
  let seq = 0;
  let applied = 0;
  let inFlight: { controller: AbortController; timer: ReturnType<typeof setTimeout> } | null = null;
  let pending = false;
  let disposed = false;

  const settle = (own: { controller: AbortController; timer: ReturnType<typeof setTimeout> }) => {
    clearTimeout(own.timer);
    if (inFlight !== own) return;
    inFlight = null;
    if (pending && !disposed) { pending = false; start(); }
  };
  const start = () => {
    const id = ++seq;
    const controller = new AbortController();
    const own = { controller, timer: setTimeout(() => { controller.abort(); settle(own); }, timeoutMs) };
    inFlight = own;
    read(controller.signal).then(
      (value) => { if (!disposed && id > applied) { applied = id; apply(value); } settle(own); },
      () => settle(own),
    );
  };

  return {
    request: () => {
      if (disposed) return;
      if (inFlight) pending = true;
      else start();
    },
    dispose: () => {
      disposed = true;
      pending = false;
      if (inFlight) { clearTimeout(inFlight.timer); inFlight.controller.abort(); inFlight = null; }
    },
  };
}
