/** Start with Windows: off by default, read and changed only through the shell's two
 *  commands, and never asked of the shell outside the desktop app. */
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ shell: true, invoke: vi.fn() }));
vi.mock('./daemon.ts', () => ({ isTauri: () => mocks.shell }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));
import { ONLY_IN_THE_APP, START_WITH_WINDOWS_DEFAULT, readStartWithWindows, setStartWithWindows } from './startWithWindows.ts';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.shell = true;
});

it('the default is off', () => {
  expect(START_WITH_WINDOWS_DEFAULT).toBe(false);
});

it('reads the state from the shell, and only reads', async () => {
  mocks.invoke.mockResolvedValue({ on: true, allowed: true, reason: null });
  expect(await readStartWithWindows()).toEqual({ on: true, allowed: true, reason: null });
  expect(mocks.invoke.mock.calls).toEqual([['start_with_windows_get']]);
});

it('turning it on and off asks the shell with the choice, and returns what the shell now reads', async () => {
  mocks.invoke.mockResolvedValueOnce({ on: true, allowed: true, reason: null }).mockResolvedValueOnce({ on: false, allowed: true, reason: null });
  expect((await setStartWithWindows(true)).on).toBe(true);
  expect((await setStartWithWindows(false)).on).toBe(false);
  expect(mocks.invoke.mock.calls).toEqual([['start_with_windows_set', { on: true }], ['start_with_windows_set', { on: false }]]);
});

it('a refusal from the shell (a developer build) reaches the caller', async () => {
  mocks.invoke.mockRejectedValue('A developer build never adds itself to Windows start. The installed app can.');
  await expect(setStartWithWindows(true)).rejects.toBe('A developer build never adds itself to Windows start. The installed app can.');
});

it('outside the desktop app it reads off, cannot change, says why, and never calls the shell', async () => {
  mocks.shell = false;
  expect(await readStartWithWindows()).toEqual({ on: START_WITH_WINDOWS_DEFAULT, allowed: false, reason: ONLY_IN_THE_APP });
  await expect(setStartWithWindows(true)).rejects.toThrow(ONLY_IN_THE_APP);
  expect(mocks.invoke).not.toHaveBeenCalled();
});
