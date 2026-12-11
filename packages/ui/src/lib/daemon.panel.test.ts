/**
 * The window's side of the panel proof (design note § 3 and § 8: P12, and P9 and P14 as the
 * page sees them). Written red first (PP-T); `lib/daemon.ts` makes it
 * green (PP-B).
 *
 * THE CONTRACT PP-B MUST MEET here (no new export is needed; these are behaviours of the existing module):
 *  1. In Tauri (`isTauri()`), `initDaemonUrl()` asks the shell for the token ONCE: `invoke('panel_token')`, however many
 *     callers await it. Dev or production build alike. Outside Tauri it never asks.
 *  2. Once it has the token, it wraps `globalThis.fetch` so that a request to the daemon base, and only the daemon base
 *     (same scheme, host and port as `daemonHttpUrl('/')`), carries `x-nakama-panel: <token>`. Any other origin, a
 *     look-alike port or host, gets nothing added. The caller's own headers are kept; a `Request` and a `URL` input work.
 *  3. If `invoke('panel_token')` fails (attached daemon, an old shell), `initDaemonUrl()` still resolves and nothing is
 *     added: the page works as before and the daemon's own refusal says what is wrong.
 *  4. The token is kept in the module's closure: not on `window`, not in localStorage or sessionStorage.
 *
 * RED TODAY, and why: `initDaemonUrl` never calls `invoke('panel_token')` and does not wrap fetch, so each Tauri case
 * fails on its assertion. PASS TODAY on purpose (pins): the browser case (no Tauri: no ask, no header), the foreign
 * origin cases (nothing is added today), the failed-token case, and the storage case.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));

const TOKEN = '8a46b965333ed0d6edbc071c73c4821e9040d9238a570bfd42b12c754d472710';
const DAEMON = 'http://127.0.0.1:3737';
const HEADER = 'x-nakama-panel';

let sent: { url: string; headers: Headers }[];
let storage: { setItem: ReturnType<typeof vi.fn> };
let win: Record<string, unknown>;

/** The fetch underneath: records what reached the network, after any wrap. */
function networkFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = input instanceof Request ? input : null;
  const url = request ? request.url : String(input);
  const headers = new Headers(request?.headers);
  new Headers(init?.headers).forEach((v, k) => headers.set(k, v));
  sent.push({ url, headers });
  return Promise.resolve(new Response('{}', { status: 200 }));
}

function setup({ tauri, dev = false, tokenFails = false }: { tauri: boolean; dev?: boolean; tokenFails?: boolean }) {
  sent = [];
  storage = { setItem: vi.fn() };
  win = { location: { origin: 'http://tauri.localhost', href: 'http://tauri.localhost/' }, localStorage: storage, sessionStorage: storage };
  if (tauri) win.__TAURI_INTERNALS__ = {};
  vi.stubGlobal('window', win);
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('sessionStorage', storage);
  vi.stubGlobal('fetch', vi.fn(networkFetch));
  vi.stubEnv('DEV', dev);
  mocks.invoke.mockImplementation(async (command: string) => {
    if (command === 'daemon_url') return DAEMON;
    if (command === 'panel_token') { if (tokenFails) throw new Error('Panel proof off: attached daemon'); return TOKEN; }
    throw new Error(`unexpected invoke ${command}`);
  });
}

async function boot() {
  const daemon = await import('./daemon.ts');
  await daemon.initDaemonUrl();
  return daemon;
}
const headerOn = (i: number) => sent[i]!.headers.get(HEADER);

beforeEach(() => { vi.resetModules(); mocks.invoke.mockReset(); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('P12: in the Nakama window, the token rides on daemon calls and nowhere else', () => {
  it('asks the shell for the token exactly once, however many callers boot', async () => {
    setup({ tauri: true });
    const daemon = await import('./daemon.ts');
    await Promise.all([daemon.initDaemonUrl(), daemon.initDaemonUrl(), daemon.initDaemonUrl()]);
    await daemon.initDaemonUrl();
    expect(mocks.invoke.mock.calls.filter(([c]) => c === 'panel_token')).toHaveLength(1);
  });

  it('a daemon call carries the header, with the caller\'s own headers kept', async () => {
    setup({ tauri: true });
    const daemon = await boot();
    await fetch(daemon.daemonHttpUrl('/api/avatar/converse'), { method: 'POST', headers: { 'content-type': 'application/json', 'x-nakama-ui': '1' }, body: '{}' });
    expect(headerOn(0)).toBe(TOKEN);
    expect(sent[0]!.headers.get('content-type')).toBe('application/json');
    expect(sent[0]!.headers.get('x-nakama-ui')).toBe('1');
  });

  it('a Headers object, a URL input and a Request input to the daemon carry it too', async () => {
    setup({ tauri: true });
    const daemon = await boot();
    await fetch(daemon.daemonHttpUrl('/api/settings'), { method: 'PUT', headers: new Headers({ 'content-type': 'application/json' }), body: '{}' });
    await fetch(new URL(daemon.daemonHttpUrl('/api/notebook')));
    await fetch(new Request(daemon.daemonHttpUrl('/api/personas'), { method: 'POST', body: '{}' }));
    expect([headerOn(0), headerOn(1), headerOn(2)]).toEqual([TOKEN, TOKEN, TOKEN]);
  });

  it('in a dev build inside Tauri (the Vite origin fronts the daemon), daemon calls carry it as well', async () => {
    setup({ tauri: true, dev: true });
    const daemon = await boot();
    await fetch(daemon.daemonHttpUrl('/api/settings'));
    expect(headerOn(0)).toBe(TOKEN);
  });

  it.each([
    ['another site', 'https://evil.example/api/settings'],
    ['a look-alike port', 'http://127.0.0.1:37370/api/settings'],
    ['a look-alike host', 'http://127.0.0.1:3737.evil.example/api/settings'],
    ['credentials before an evil host', 'http://127.0.0.1:3737@evil.example/api/settings'],
    ['the daemon host over another scheme', 'https://127.0.0.1:3737/api/settings'],
    ['the Streamer.bot socket host', 'http://127.0.0.1:8080/'],
  ])('PIN (passes today, must stay): %s gets no header', async (_why, url) => {
    setup({ tauri: true });
    await boot();
    await fetch(url);
    expect(headerOn(0)).toBeNull();
  });

  it('PIN (passes today, must stay): a failed token ask still boots, and nothing is added', async () => {
    setup({ tauri: true, tokenFails: true });
    const daemon = await boot();
    await fetch(daemon.daemonHttpUrl('/api/settings'));
    expect(headerOn(0)).toBeNull();
    expect(daemon.daemonHttpUrl('/api/x')).toBe(`${DAEMON}/api/x`);
  });

  it('PIN (passes today, must stay): the token is kept in the module, not on window or in storage', async () => {
    setup({ tauri: true });
    await boot();
    expect(JSON.stringify(win)).not.toContain(TOKEN);
    expect(storage.setItem.mock.calls.flat().join(' ')).not.toContain(TOKEN);
  });
});

describe('P14: a page outside the window (OBS overlay, the chat desk in a browser) holds no token', () => {
  it('PIN (passes today): outside Tauri, no ask and no header', async () => {
    setup({ tauri: false });
    const daemon = await boot();
    await fetch(daemon.daemonHttpUrl('/api/chat/hide'), { method: 'POST', body: '{}' });
    expect(mocks.invoke).not.toHaveBeenCalled();
    expect(headerOn(0)).toBeNull();
  });
});
