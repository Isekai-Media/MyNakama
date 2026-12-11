import { logger } from '../core/logger.js';

/**
 * Many proxies (Vite's dev proxy is one of them) close idle WebSockets after
 * a few minutes of zero traffic. Browsers also tear down half-open sockets
 * eventually. Installing a periodic ping with a pong-timeout fence keeps the
 * connection alive AND surfaces dead sockets fast.
 *
 * The `ws` library used by @fastify/websocket exposes raw `ping()` / `pong`
 * event. Returns a disposer the caller invokes on socket close.
 */
export interface PingableSocket {
  readyState: number;
  ping: (data?: unknown, mask?: boolean, cb?: (err?: Error) => void) => void;
  terminate: () => void;
  on: (event: string, listener: (...args: unknown[]) => void) => void;
}

export function installKeepalive(
  socket: PingableSocket,
  label: string,
  intervalMs = 25_000,
  graceMs = 10_000,
): () => void {
  let alive = true;
  let intervalHandle: ReturnType<typeof setInterval> | null = null;
  let graceTimer: ReturnType<typeof setTimeout> | null = null;

  const onPong = () => {
    alive = true;
    if (graceTimer) {
      clearTimeout(graceTimer);
      graceTimer = null;
    }
  };
  socket.on('pong', onPong);

  intervalHandle = setInterval(() => {
    if (socket.readyState !== 1 /* OPEN */) return;
    if (!alive) {
      logger.warn({ label }, 'ws pong missed — terminating dead socket');
      socket.terminate();
      return;
    }
    alive = false;
    try {
      socket.ping();
    } catch (err) {
      logger.debug({ err, label }, 'ws ping failed');
    }
    if (graceTimer) clearTimeout(graceTimer);
    graceTimer = setTimeout(() => {
      // No pong by deadline — let the next tick terminate.
    }, graceMs);
  }, intervalMs);

  return () => {
    if (intervalHandle) clearInterval(intervalHandle);
    if (graceTimer) clearTimeout(graceTimer);
  };
}
