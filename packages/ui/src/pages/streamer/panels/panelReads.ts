import { daemonHttpUrl, fullFeedUrl } from '../../../lib/daemon.ts';

export const PANEL_READ_TIMEOUT_MS = 5000;
const RECONNECT_INITIAL_MS = 500;
const RECONNECT_MAX_MS = 10000;
interface Socket {
  addEventListener(type: 'open' | 'message' | 'close' | 'error', fn: (event: { data?: unknown }) => void): void;
  close(): void;
}

/** A panel owns its subscription; collapse cancels both the socket and reconnect. `url` as a function is asked once
 *  per connect: the window's full feed needs a fresh ticket each time (`fullFeedUrl`). */
export function subscribePanelEvents(
  receive: (event: unknown) => void, connected: (value: boolean) => void,
  deps: { open: (url: string) => Socket; url: string | (() => Promise<string>) } = { open: url => new WebSocket(url), url: () => fullFeedUrl() },
): () => void {
  let stopped = false, socket: Socket | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const connect = (attempt: number) => {
    if (stopped) return;
    if (typeof deps.url !== 'string') {
      void deps.url().then(url => open(url, attempt), () => { /* fullFeedUrl does not reject */ });
      return;
    }
    open(deps.url, attempt);
  };
  const open = (url: string, attempt: number) => {
    if (stopped) return;
    const ws = deps.open(url); socket = ws;
    let opened = false;
    ws.addEventListener('open', () => { if (!stopped && socket === ws) { opened = true; connected(true); } });
    ws.addEventListener('message', event => {
      if (stopped || socket !== ws) return;
      let value: unknown;
      try { value = JSON.parse(typeof event.data === 'string' ? event.data : ''); } catch { return; }
      receive(value);
    });
    ws.addEventListener('error', () => { if (!stopped && socket === ws) connected(false); });
    ws.addEventListener('close', () => {
      if (stopped || socket !== ws) return;
      socket = null; connected(false);
      timer = setTimeout(() => connect(opened ? 0 : attempt + 1), Math.min(RECONNECT_MAX_MS, RECONNECT_INITIAL_MS * 2 ** attempt));
    });
  };
  connect(0);
  return () => { stopped = true; clearTimeout(timer); socket?.close(); socket = null; };
}

/** Parent cancellation and a bounded read; no request outlives its mounted panel. */
export async function panelRead(path: string, parent: AbortSignal): Promise<unknown> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  parent.addEventListener('abort', abort, { once: true });
  if (parent.aborted) abort();
  const timeout = setTimeout(abort, PANEL_READ_TIMEOUT_MS);
  try {
    const response = await fetch(daemonHttpUrl(path), { signal: controller.signal });
    if (!response.ok) throw new Error(`panel read: HTTP ${response.status}`);
    return await response.json();
  } finally { clearTimeout(timeout); parent.removeEventListener('abort', abort); }
}
