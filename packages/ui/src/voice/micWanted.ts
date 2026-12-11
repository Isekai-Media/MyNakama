import { isMicWantedSnapshot, MIC_WANTED_EVENTS, MIC_WANTED_ROUTE, type MicWantedBody, type MicWantedSnapshot } from '@nakama/contracts/voice';
import { daemonHttpUrl, daemonWsUrl } from '../lib/daemon.ts';

/**
 * The page side of the mic's wanted state (contract in `@nakama/contracts/voice`). The page owns the
 * mic: it OBEYS every change it did not make (the tray turning it on or off, hidden or shown, with no reload), and it
 * REPORTS its own settled state whenever that differs from the daemon's (its Talk button, a close of its own such as
 * the voice going off, or an obeyed start the controller refused). So the last word wins, and the daemon's bit is
 * always the mic as the page last told it. Nothing here animates or polls: one socket, one PUT per change.
 */
const RETRY_MS = 1500;
interface MicPage { micOn: boolean; starting: boolean }
interface Store { getState(): MicPage; subscribe(cb: () => void): () => void }
interface Actions { start(): Promise<void> | void; stop(): void }
interface Socket { onmessage: ((event: { data: unknown }) => void) | null; onclose: (() => void) | null; onerror: (() => void) | null; close(): void }
interface MicWantedDeps {
  open?(): Socket;
  put?(body: MicWantedBody): Promise<void>;
  /** This page's id on its reports; the change it caused comes back with it and is never obeyed. */
  origin?: string;
}

async function putWanted(body: MicWantedBody): Promise<void> {
  const res = await fetch(daemonHttpUrl(MIC_WANTED_ROUTE), { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`mic state refused (${res.status})`);
}

export function followMicWanted(store: Store, actions: Actions, deps: MicWantedDeps = {}): () => void {
  const open = deps.open ?? (() => new WebSocket(daemonWsUrl(MIC_WANTED_EVENTS)) as unknown as Socket);
  const put = deps.put ?? putWanted;
  const origin = deps.origin ?? crypto.randomUUID();
  let daemon: MicWantedSnapshot | null = null, handled = -1, reported: boolean | undefined;
  let stopped = false, socket: Socket | undefined, retry: ReturnType<typeof setTimeout> | undefined;

  const obey = (on: boolean) => {
    const page = store.getState();
    if (on && !page.micOn && !page.starting) void Promise.resolve(actions.start()).catch(() => undefined);
    else if (!on && (page.micOn || page.starting)) actions.stop();
  };
  /** One PUT per settled difference; a refused one (a page with no panel proof) is not retried until the next change. */
  const reconcile = () => {
    if (stopped || !daemon) return;
    const page = store.getState();
    if (page.starting || page.micOn === daemon.on || reported === page.micOn) return;
    reported = page.micOn;
    void put({ on: page.micOn, origin }).catch(() => undefined);
  };
  const receive = (state: MicWantedSnapshot) => {
    daemon = state; reported = undefined;
    if (state.seq !== handled) {
      handled = state.seq;
      if (state.origin !== origin) obey(state.on);
    }
    reconcile();
  };
  const connect = () => {
    if (stopped) return;
    const ws = open(); socket = ws;
    const lost = () => {
      if (stopped || socket !== ws) return;
      socket = undefined; daemon = null; ws.close(); retry = setTimeout(connect, RETRY_MS);
    };
    ws.onmessage = event => {
      if (stopped || socket !== ws) return;
      try { const value: unknown = JSON.parse(String(event.data)); if (isMicWantedSnapshot(value)) receive(value); else lost(); }
      catch { lost(); }
    };
    ws.onclose = lost; ws.onerror = lost;
  };
  const unsubscribe = store.subscribe(reconcile);
  connect();
  return () => { stopped = true; unsubscribe(); clearTimeout(retry); socket?.close(); };
}
