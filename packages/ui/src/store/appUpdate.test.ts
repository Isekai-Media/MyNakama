/**
 * The in-app update's flow, through a fake shell: a check after the start that never blocks, a notice
 * when a newer version exists, one install on the click, and a plain failure that leaves the app as it is.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UPDATE_CHECK_DELAY_MS, scheduleUpdateCheck, useAppUpdate, type UpdateInfo, type UpdateShell } from './appUpdate.ts';

const INFO: UpdateInfo = { version: '0.1.1', currentVersion: '0.1.0', notes: 'Work in progress: expect bugs.', date: '2026-12-11 0:00:00.0 +00:00:00' };
const REFUSED = "The update's signature does not match this copy of Nakama, so it was refused. Nothing was installed.";

function shell(over: Partial<UpdateShell> = {}): UpdateShell {
  return { check: vi.fn(async () => INFO), install: vi.fn(async () => {}), ...over };
}

afterEach(() => {
  useAppUpdate.setState({ phase: { kind: 'idle' } });
  vi.useRealTimers();
});

describe('the check', () => {
  it('a newer version makes the notice available with its version and notes', async () => {
    await useAppUpdate.getState().check(shell());
    expect(useAppUpdate.getState().phase).toEqual({ kind: 'available', info: INFO });
  });

  it('no newer version leaves nothing to show', async () => {
    await useAppUpdate.getState().check(shell({ check: async () => null }));
    expect(useAppUpdate.getState().phase).toEqual({ kind: 'idle' });
  });

  it('a failed check says so in the shell\'s plain words', async () => {
    await useAppUpdate.getState().check(shell({ check: async () => { throw 'Updates are not set up in this build of Nakama.'; } }));
    expect(useAppUpdate.getState().phase).toEqual({ kind: 'failed', stage: 'check', message: 'Updates are not set up in this build of Nakama.' });
  });

  it('runs once after the start delay, off the start path, and a cancelled check never runs', async () => {
    vi.useFakeTimers();
    const fake = shell();
    const cancel = scheduleUpdateCheck(fake);
    expect(fake.check).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_DELAY_MS);
    expect(fake.check).toHaveBeenCalledTimes(1);
    cancel();
    const cancelled = shell();
    scheduleUpdateCheck(cancelled)();
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_DELAY_MS);
    expect(cancelled.check).not.toHaveBeenCalled();
  });
});

describe('the install', () => {
  it('one click installs the update the check found', async () => {
    const fake = shell();
    await useAppUpdate.getState().check(fake);
    const pending = useAppUpdate.getState().install(fake);
    expect(useAppUpdate.getState().phase).toEqual({ kind: 'installing', info: INFO });
    await pending;
    expect(fake.install).toHaveBeenCalledTimes(1);
  });

  it('a second click while installing does not start a second install', async () => {
    const fake = shell({ install: vi.fn(() => new Promise<void>(() => {})) });
    await useAppUpdate.getState().check(fake);
    void useAppUpdate.getState().install(fake);
    void useAppUpdate.getState().install(fake);
    expect(fake.install).toHaveBeenCalledTimes(1);
  });

  it('a refused signature says so plainly and keeps the version it found, so the app runs on', async () => {
    const fake = shell({ install: async () => { throw REFUSED; } });
    await useAppUpdate.getState().check(fake);
    await useAppUpdate.getState().install(fake);
    expect(useAppUpdate.getState().phase).toEqual({ kind: 'failed', stage: 'install', message: REFUSED, info: INFO });
  });

  it('Later while a download runs hides the notice, and a failure after it still says so', async () => {
    let fail!: (reason: string) => void;
    await useAppUpdate.getState().check(shell());
    const running = useAppUpdate.getState().install(shell({ install: () => new Promise<void>((_, reject) => { fail = reject; }) }));
    expect(useAppUpdate.getState().phase.kind).toBe('installing');
    useAppUpdate.getState().dismiss();
    expect(useAppUpdate.getState().phase).toEqual({ kind: 'dismissed' });
    fail('Nakama could not reach the update server.');
    await running;
    expect(useAppUpdate.getState().phase).toEqual({ kind: 'failed', stage: 'install', message: 'Nakama could not reach the update server.', info: INFO });
  });

  it('dismissing hides the notice for this run', async () => {
    await useAppUpdate.getState().check(shell());
    useAppUpdate.getState().dismiss();
    expect(useAppUpdate.getState().phase).toEqual({ kind: 'dismissed' });
  });
});
