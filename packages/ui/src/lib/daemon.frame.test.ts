/**
 * A framed page asks the shell nothing (review
 * finding 1). WebView2 runs the shell's scripts in every frame, so the Studio's preview frame (the OBS page, served by
 * the daemon) carries `__TAURI_INTERNALS__`, but its IPC may never answer there. Its daemon is its own origin, and it
 * asks no panel token. The shell's own window still asks `daemon_url` and `panel_token` (daemon.panel.test.ts).
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));

const FRAME_ORIGIN = 'http://127.0.0.1:3737';
const DAEMON = 'http://127.0.0.1:3737';

function page(framed: boolean) {
  const win: Record<string, unknown> = {
    location: { origin: framed ? FRAME_ORIGIN : 'http://tauri.localhost', href: framed ? `${FRAME_ORIGIN}/overlay/avatar?preview=1` : 'http://tauri.localhost/' },
    __TAURI_INTERNALS__: {},
  };
  win.top = framed ? {} : win;
  vi.stubGlobal('window', win);
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
  vi.stubEnv('DEV', false);
}

beforeEach(() => { vi.resetModules(); mocks.invoke.mockReset(); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it('a frame whose shell IPC never settles still boots: the daemon is its own origin, and nothing is asked', async () => {
  page(true);
  mocks.invoke.mockImplementation(() => new Promise(() => {}));
  const daemon = await import('./daemon.ts');
  const booted = await Promise.race([
    daemon.initDaemonUrl().then(() => 'booted'),
    new Promise((resolve) => setTimeout(() => resolve('hung'), 200)),
  ]);
  expect(booted).toBe('booted');
  expect(mocks.invoke).not.toHaveBeenCalled();
  expect(daemon.daemonHttpUrl('/api/health')).toBe(`${FRAME_ORIGIN}/api/health`);
  expect(daemon.daemonWsUrl('/ws')).toBe('ws://127.0.0.1:3737/ws');
  expect(daemon.needsSocketTicket()).toBe(false);
});

it("the shell's own window still asks the shell where the daemon lives, and for the token", async () => {
  page(false);
  mocks.invoke.mockImplementation(async (command: string) => (command === 'daemon_url' ? DAEMON : 'token'));
  const daemon = await import('./daemon.ts');
  await daemon.initDaemonUrl();
  expect(mocks.invoke.mock.calls.map(([c]) => c)).toEqual(['daemon_url', 'panel_token']);
  expect(daemon.daemonHttpUrl('/api/x')).toBe(`${DAEMON}/api/x`);
  expect(daemon.needsSocketTicket()).toBe(true);
});
