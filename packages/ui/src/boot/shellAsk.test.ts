/**
 * The shell's word on the start: WebView2 runs
 * the shell's scripts in every frame, and the shell says its word to the top frame only. A framed page (the Studio's
 * preview of the OBS page) must not wait on it; the shell's own window still does.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { askShell } from './shellAsk.ts';

const shellWindow = (framed: boolean, word?: unknown) => {
  const w: Record<string, unknown> = { __TAURI_INTERNALS__: { invoke: async () => undefined } };
  w.top = framed ? {} : w;
  if (word !== undefined) w.__nakamaShellStart = word;
  vi.stubGlobal('window', w);
};
afterEach(() => { vi.unstubAllGlobals(); });

it('a framed page in the shell is a plain page: it does not wait on the shell', async () => {
  shellWindow(true);
  expect(await askShell()).toBeNull();
});

it("the shell's own window waits for the word, and takes it once said", async () => {
  shellWindow(false);
  expect(await askShell()).toEqual({ state: 'starting', reason: null });
  shellWindow(false, { state: 'ready', reason: null });
  expect(await askShell()).toEqual({ state: 'ready', reason: null });
});

it('outside the shell (a browser, OBS) nothing waits', async () => {
  vi.stubGlobal('window', { top: null });
  expect(await askShell()).toBeNull();
});
