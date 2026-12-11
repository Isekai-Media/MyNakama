/**
 * The spoken-utterance feed (talks E2): what the companion is heard saying, one row per phrase,
 * read from the daemon's `/ws` stream as data (`isSpokenUtterance`). The desk's spoken strip and the Streamer's AI
 * card subscribe to it (`subscribeSpoken`) and read its history (`fetchSpokenHistory`).
 */
import { isSpokenUtterance, SPOKEN_UTTERANCE_TOPIC, SPOKEN_UTTERANCES_ROUTE, type SpokenUtterance } from '../api/utterance.ts';
import { daemonHttpUrl, fullFeedUrl } from '../lib/daemon.ts';

const RECONNECT_INITIAL_MS = 500;
const RECONNECT_MAX_MS = 10_000;

interface SpokenHistoryDeps {
  url: (path: string) => string;
  get: (url: string, init: { signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
}

/**
 * The phrases the daemon still holds, oldest first, all five sources: only rows that pass `isSpokenUtterance`.
 * A refused read throws. The daemon's memory ends with the daemon, so an empty list after its restart is normal.
 */
export async function fetchSpokenHistory(
  opts: { limit?: number; signal?: AbortSignal } = {},
  deps: SpokenHistoryDeps = { url: daemonHttpUrl, get: (url, init) => fetch(url, init) },
): Promise<SpokenUtterance[]> {
  const query = opts.limit === undefined ? '' : `?limit=${opts.limit}`;
  const res = await deps.get(deps.url(`${SPOKEN_UTTERANCES_ROUTE}${query}`), { signal: opts.signal });
  if (!res.ok) throw new Error(`spoken history: HTTP ${res.status}`);
  const body = await res.json() as { utterances?: unknown } | null;
  return Array.isArray(body?.utterances) ? body.utterances.filter(isSpokenUtterance) : [];
}

interface SocketLike {
  addEventListener(type: 'message' | 'close', fn: (e: { data?: unknown }) => void): void;
  close(): void;
}
/** `url` as a function is asked once per connect: the window's full feed needs a fresh ticket each time (`fullFeedUrl`). */
interface SpokenFeedDeps { open: (url: string) => SocketLike; url: string | (() => Promise<string>) }

/**
 * Subscribe to the daemon's spoken utterances. Each message of the contract's type is handed on
 * unvalidated (the caller validates); others are ignored. Reconnects with backoff; returns the unsubscribe.
 */
export function subscribeSpoken(
  onUtterance: (raw: unknown) => void,
  deps: SpokenFeedDeps = { open: (url) => new WebSocket(url), url: () => fullFeedUrl() },
): () => void {
  let stopped = false, socket: SocketLike | null = null;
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
    const ws = deps.open(url);
    socket = ws;
    ws.addEventListener('message', (e) => {
      let msg: unknown;
      try { msg = JSON.parse(typeof e.data === 'string' ? e.data : ''); } catch { return; }
      if (msg && typeof msg === 'object' && (msg as { type?: unknown }).type === SPOKEN_UTTERANCE_TOPIC) onUtterance(msg);
    });
    ws.addEventListener('close', () => {
      if (stopped || socket !== ws) return;
      timer = setTimeout(() => connect(attempt + 1), Math.min(RECONNECT_MAX_MS, RECONNECT_INITIAL_MS * 2 ** attempt));
    });
  };
  connect(0);
  return () => { stopped = true; clearTimeout(timer); socket?.close(); };
}
