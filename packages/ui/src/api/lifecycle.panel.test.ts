/**
 * The two reads the wake word's merge made private: the lifecycle panel's
 * read, which names the transcript files, and the heard list in Audio settings. Neither caller sends the proof itself:
 * `lib/daemon.ts` puts it on every fetch to the daemon in the Nakama window, so these pin that the callers go through
 * that fetch, with the token, in the window, and with nothing added outside it (a browser page holds no token).
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));

const TOKEN = '8a46b965333ed0d6edbc071c73c4821e9040d9238a570bfd42b12c754d472710';
const DAEMON = 'http://127.0.0.1:3737';
const HEADER = 'x-nakama-panel';

let sent: { url: string; headers: Headers }[];

function setup(tauri: boolean, body: unknown) {
  sent = [];
  const storage = { setItem: vi.fn() };
  const win: Record<string, unknown> = { location: { origin: 'http://tauri.localhost', href: 'http://tauri.localhost/' }, localStorage: storage, sessionStorage: storage };
  if (tauri) win.__TAURI_INTERNALS__ = {};
  vi.stubGlobal('window', win);
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('sessionStorage', storage);
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : null;
    const headers = new Headers(request?.headers);
    new Headers(init?.headers).forEach((v, k) => headers.set(k, v));
    sent.push({ url: request ? request.url : String(input), headers });
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
  }));
  vi.stubEnv('DEV', false);
  mocks.invoke.mockImplementation(async (command: string) => {
    if (command === 'daemon_url') return DAEMON;
    if (command === 'panel_token') return TOKEN;
    throw new Error(`unexpected invoke ${command}`);
  });
}

beforeEach(() => { vi.resetModules(); mocks.invoke.mockReset(); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it('in the window, the lifecycle panel’s read carries the proof and gets both transcript files', async () => {
  setup(true, { personaId: 'host', state: 'running', transcriptPath: 'a.log', sessionTranscriptPath: 'host-session-15-00-00.txt', entries: [] });
  await (await import('../lib/daemon.ts')).initDaemonUrl();
  const { fetchLifecycle } = await import('./lifecycle.ts');
  const res = await fetchLifecycle('host');
  expect(sent[0]!.url).toBe(`${DAEMON}/api/personas/host/lifecycle`);
  expect(sent[0]!.headers.get(HEADER)).toBe(TOKEN);
  expect(res?.sessionTranscriptPath).toBe('host-session-15-00-00.txt');
});

it('in the window, the heard list in Audio settings carries the proof', async () => {
  setup(true, { words: [] });
  await (await import('../lib/daemon.ts')).initDaemonUrl();
  const { fetchHeardAfterWake } = await import('../pages/settings/panels/AudioPanel.tsx');
  await fetchHeardAfterWake();
  expect(sent[0]!.url).toBe(`${DAEMON}/api/record/heard-after-wake`);
  expect(sent[0]!.headers.get(HEADER)).toBe(TOKEN);
});

it('outside the window (a browser page), neither read carries a token: the daemon refuses it there', async () => {
  setup(false, { words: [], entries: [] });
  const daemon = await import('../lib/daemon.ts');
  await daemon.initDaemonUrl();
  const { fetchLifecycle } = await import('./lifecycle.ts');
  const { fetchHeardAfterWake } = await import('../pages/settings/panels/AudioPanel.tsx');
  await fetchLifecycle('host');
  await fetchHeardAfterWake();
  expect(sent.map((s) => s.headers.get(HEADER))).toEqual([null, null]);
  expect(mocks.invoke).not.toHaveBeenCalledWith('panel_token');
});
