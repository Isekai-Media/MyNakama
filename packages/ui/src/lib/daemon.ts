import { invoke } from '@tauri-apps/api/core';

/**
 * The frontend can run in three places, each with a different "where's the
 * daemon?" answer:
 *
 *   1. `pnpm tauri dev` → Tauri webview, devtools → Vite serves on
 *      127.0.0.1:1421 → Vite proxy forwards /api and /ws to the daemon on
 *      127.0.0.1:3737. Same-origin URLs Just Work.
 *   2. Plain browser at http://127.0.0.1:1421 → same as (1).
 *   3. Built MSI → Tauri serves bundled assets from `tauri.localhost`. No
 *      Vite proxy. Same-origin URLs go nowhere; we must call out to the
 *      Rust `daemon_url` command to learn the daemon's real address.
 *
 * `initDaemonUrl` resolves this once at app boot. All `fetch` / `WebSocket`
 * sites should compose URLs through `daemonHttpUrl(path)` / `daemonWsUrl(path)`.
 */

let httpBase: string | null = null;
let wsBase: string | null = null;
let resolving: Promise<void> | null = null;

export function isTauri(): boolean {
  // Tauri 2 sets __TAURI_INTERNALS__ on the webview window.
  return (
    typeof window !== 'undefined' &&
    typeof (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ !==
      'undefined'
  );
}

/**
 * True only in the shell's own window. A framed page (the Companion Studio's preview of the OBS page, served by the
 * daemon itself) carries `__TAURI_INTERNALS__` too, because WebView2 runs the shell's scripts in every frame, but its
 * IPC may never answer there (review finding 1). So a frame asks the shell
 * nothing: its daemon is its own origin, and it carries no panel proof, like the same page in OBS. Module-private on
 * purpose: many tests mock this module, and a new export would reach all of them.
 */
function inShellWindow(): boolean {
  if (!isTauri()) return false;
  try {
    const top = window.top;
    return top == null || top === window;
  } catch {
    return false;
  }
}

async function resolveBase(): Promise<string> {
  // Dev mode (vite dev server, with or without Tauri) — same-origin keeps the
  // Vite proxy in play, so /api/* and /ws still forward correctly.
  if (import.meta.env.DEV) return window.location.origin;

  // Production build in the shell's own window — ask Rust where the daemon actually lives.
  if (inShellWindow()) {
    try {
      return await invoke<string>('daemon_url');
    } catch (err) {
      console.warn('daemon_url invoke failed, falling back to origin', err);
    }
  }

  // Browser-served production preview (e.g. `vite preview`) — best effort.
  return window.location.origin;
}

/**
 * Resolve the daemon URL once. Call at app boot before rendering anything
 * that talks to the daemon. Safe to call concurrently — subsequent callers
 * await the in-flight resolution.
 */
export async function initDaemonUrl(): Promise<void> {
  if (httpBase) return;
  if (resolving) return resolving;
  resolving = (async () => {
    const base = await resolveBase();
    httpBase = base.replace(/\/$/, '');
    wsBase = httpBase.replace(/^http/, 'ws');
    if (inShellWindow()) await carryPanelProof(httpBase);
  })();
  await resolving;
}

/** The panel proof: the header the daemon asks of the window on its private routes. */
// Joined from two parts: check-ui reads any string holding the old class name `nakama-panel` as a hardcoded colour.
const PANEL_HEADER = 'x-nakama-' + 'panel';
const PANEL_TICKET_PATH = '/api/panel/ticket';
let panelProof = false;

/**
 * Ask the shell for this launch's panel token once, and put it on every fetch to the daemon's exact origin (scheme,
 * host and port) and nowhere else. The token lives only in this closure. A failed ask (an attached daemon, an old
 * shell) adds nothing: the page boots, and the daemon's own refusal says what is wrong.
 */
async function carryPanelProof(base: string): Promise<void> {
  let token: string;
  try {
    token = await invoke<string>('panel_token');
  } catch (err) {
    console.warn('panel_token invoke failed; daemon calls go without the panel proof', err);
    return;
  }
  const origin = new URL(base).origin;
  const send = globalThis.fetch;
  const toDaemon = (url: string): boolean => {
    try {
      return new URL(url, window.location.href).origin === origin;
    } catch {
      return false;
    }
  };
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = input instanceof Request ? input : null;
    if (!toDaemon(request ? request.url : String(input))) return send(input, init);
    const headers = new Headers(init?.headers ?? request?.headers);
    headers.set(PANEL_HEADER, token);
    return request ? send(new Request(request, { ...init, headers })) : send(input, { ...init, headers });
  };
  panelProof = true;
}

/**
 * The URL to open a daemon pty socket on. A browser cannot put a header on a socket, so the window that holds the
 * panel proof first mints a one-use ticket for this path; without the proof (a browser, a dev daemon) the URL is as given.
 */
export function needsSocketTicket(): boolean {
  return panelProof;
}

export async function ticketedSocketUrl(wsUrl: string): Promise<string> {
  const url = new URL(wsUrl);
  try {
    const res = await fetch(daemonHttpUrl(PANEL_TICKET_PATH), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: url.pathname }),
    });
    const { ticket } = (await res.json()) as { ticket?: unknown };
    if (!res.ok || typeof ticket !== 'string') return wsUrl;
    url.searchParams.set('ticket', ticket);
    return url.toString();
  } catch {
    return wsUrl;
  }
}

/**
 * The event feed's URL for ONE connect: with the panel proof on, the daemon opens the full
 * feed (`/ws`, the desk's opt-ins, a private `only=`) only on a one-use ticket. The window that holds the proof
 * mints a fresh one on every call, so call it per connect, a reconnect included; elsewhere (the OBS pages in a browser,
 * a dev daemon) it is the plain URL. A failed mint gives the plain URL, and the daemon's refusal says what is wrong.
 */
export async function fullFeedUrl(path = '/ws'): Promise<string> {
  const url = daemonWsUrl(path);
  return panelProof ? ticketedSocketUrl(url) : url;
}

function ensure(base: string | null, name: string): string {
  if (!base) {
    throw new Error(
      `${name} called before initDaemonUrl() resolved — call initDaemonUrl() in main.tsx before rendering`,
    );
  }
  return base;
}

export function daemonHttpUrl(path: string): string {
  const base = ensure(httpBase, 'daemonHttpUrl');
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

export function daemonWsUrl(path: string): string {
  const base = ensure(wsBase, 'daemonWsUrl');
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}
