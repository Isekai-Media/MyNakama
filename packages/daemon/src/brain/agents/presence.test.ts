/** Presence for the director: keys or mouse active, and the foreground app's coarse kind, from the
 *  shell's idle samples. Rate-limited; nothing kept but the last thing said. */
import { expect, it } from 'vitest';
import { FOREGROUND_KINDS, PRESENCE_MIN_GAP_MS, PresenceSignal, isForegroundKind } from './presence.js';

const MIN = 60_000;

it('the kinds are coarse, and only they are taken', () => {
  expect(FOREGROUND_KINDS).toEqual(['game', 'browser', 'editor', 'video', 'other']);
  expect(isForegroundKind('editor')).toBe(true);
  expect(isForegroundKind('Visual Studio Code')).toBe(false);
});

it('activity starting is said at once, with the foreground kind', () => {
  const p = new PresenceSignal();
  expect(p.sample(0, 1000, 'editor')).toEqual({ v: 1, cmd: 'presence', active: true, foreground: { kind: 'editor' } });
});

it('while active it keeps saying so (the director hears input as moments), at most once per gap', () => {
  const p = new PresenceSignal();
  p.sample(0, 1000, 'editor');
  expect(p.sample(PRESENCE_MIN_GAP_MS / 2, 1000, 'editor')).toBeNull(); // too soon
  expect(p.sample(MIN, 1000, 'editor')).toMatchObject({ active: true });
});

it('activity stopping is said once; while away nothing more', () => {
  const p = new PresenceSignal();
  p.sample(0, 1000, 'browser');
  expect(p.sample(MIN, 3 * MIN, 'browser')).toMatchObject({ active: false });
  expect(p.sample(2 * MIN, 4 * MIN, 'browser')).toBeNull();
  expect(p.sample(3 * MIN, 5 * MIN, 'browser')).toBeNull();
});

it('a change of foreground kind is said even while away', () => {
  const p = new PresenceSignal();
  p.sample(0, 5 * MIN, 'browser');
  expect(p.sample(MIN, 6 * MIN, 'game')).toEqual({ v: 1, cmd: 'presence', active: false, foreground: { kind: 'game' } });
});

it('a transition held back by the gap is said at the next sample, never lost', () => {
  const p = new PresenceSignal();
  p.sample(0, 1000, 'editor');
  expect(p.sample(PRESENCE_MIN_GAP_MS / 2, 5 * MIN, 'editor')).toBeNull();
  expect(p.sample(MIN, 6 * MIN, 'editor')).toMatchObject({ active: false });
});

it('without a kind (the shell could not tell), presence carries no foreground', () => {
  const p = new PresenceSignal();
  expect(p.sample(0, 1000, undefined)).toEqual({ v: 1, cmd: 'presence', active: true });
});

it('the last presence greets a new renderer while fresh (two minutes), never after', async () => {
  const { PRESENCE_FRESH_MS } = await import('./presence.js');
  expect(PRESENCE_FRESH_MS).toBe(2 * MIN);
  const p = new PresenceSignal();
  expect(p.greeting(0)).toBeNull();
  const said = p.sample(0, 1000, 'browser');
  expect(p.greeting(MIN)).toEqual(said);
  expect(p.greeting(2 * MIN)).toBeNull();
});
