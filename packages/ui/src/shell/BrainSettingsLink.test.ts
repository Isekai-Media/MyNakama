/** C7a: the shell's "open Settings › Brain" event routes the page itself, with no reload (desktop mode § 1, § 4). */
import { expect, it } from 'vitest';
import { createMemoryRouter } from 'react-router-dom';
import { OPEN_BRAIN_SETTINGS_EVENT } from '@nakama/contracts/onboarding';
import { BRAIN_SETTINGS_PATH, MAIN_WINDOW_LABEL, followBrainSettings, type ShellSubscribe } from './BrainSettingsLink.tsx';

/** A fake shell: records each subscription and fires its handler on demand. */
function fakeShell() {
  const handlers = new Map<string, () => void>();
  let unsubscribed = 0;
  const subscribe: ShellSubscribe = async (event, handler) => {
    handlers.set(event, handler);
    return () => {
      unsubscribed += 1;
      handlers.delete(event);
    };
  };
  return { subscribe, handlers, fire: (event: string) => handlers.get(event)?.(), unsubscribed: () => unsubscribed };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

it('the event is the contracts name, and each one routes to Settings › Brain', async () => {
  const shell = fakeShell();
  const went: string[] = [];
  followBrainSettings(MAIN_WINDOW_LABEL, shell.subscribe, (path) => went.push(path));
  await settle();
  expect([...shell.handlers.keys()]).toEqual([OPEN_BRAIN_SETTINGS_EVENT]);
  shell.fire(OPEN_BRAIN_SETTINGS_EVENT);
  shell.fire(OPEN_BRAIN_SETTINGS_EVENT);
  expect(went).toEqual([BRAIN_SETTINGS_PATH, BRAIN_SETTINGS_PATH]);
});

it('the stop unsubscribes, and a subscription that lands after the stop is undone at once', async () => {
  const shell = fakeShell();
  const went: string[] = [];
  const stopEarly = followBrainSettings(MAIN_WINDOW_LABEL, shell.subscribe, (path) => went.push(path));
  stopEarly();
  await settle();
  expect(shell.unsubscribed()).toBe(1);
  expect(shell.handlers.size).toBe(0);

  const stopLate = followBrainSettings(MAIN_WINDOW_LABEL, shell.subscribe, (path) => went.push(path));
  await settle();
  stopLate();
  expect(shell.unsubscribed()).toBe(2);
  expect(went).toEqual([]);
});

it('a refused subscription is quiet (outside the shell, or no event permission)', async () => {
  const stop = followBrainSettings(MAIN_WINDOW_LABEL, () => Promise.reject(new Error('no shell')), () => undefined);
  await settle();
  expect(() => stop()).not.toThrow();
});

it('the router moves to the Brain panel in place: same router, new location, no document load', async () => {
  const router = createMemoryRouter([{ path: '*', element: null }], { initialEntries: ['/personas'] });
  const shell = fakeShell();
  followBrainSettings(MAIN_WINDOW_LABEL, shell.subscribe, (path) => void router.navigate(path));
  await settle();
  shell.fire(OPEN_BRAIN_SETTINGS_EVENT);
  await settle();
  expect(router.state.location.pathname).toBe(BRAIN_SETTINGS_PATH);
  expect(router.state.historyAction).toBe('PUSH');
  router.dispose();
});

it.each(['presenter', 'nakama-chat', 'stage-preview'])(
  'an event while the current window is %s, not main, routes nowhere: it never subscribes',
  async (label) => {
    const shell = fakeShell();
    const went: string[] = [];
    const stop = followBrainSettings(label, shell.subscribe, (path) => went.push(path));
    await settle();
    expect(shell.handlers.size).toBe(0);
    shell.fire(OPEN_BRAIN_SETTINGS_EVENT);
    expect(went).toEqual([]);
    expect(() => stop()).not.toThrow();
  },
);
