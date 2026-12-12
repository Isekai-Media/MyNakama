/** The Arrive card and the Brain word: decided by the daemon from its own state (design § 11). */
import { describe, expect, it, vi } from 'vitest';
import type { CompanionCliStatus } from '@nakama/contracts/cli';
import { arrivalCard, brainReader, brainWord, talkWord, wakePhrase, WAKE_MODE_IN_BUILD } from './arrival.js';

const status = (id: string, installed: boolean): CompanionCliStatus =>
  ({ id, label: id, installed, launchable: installed, installs: [] } as unknown as CompanionCliStatus);
const claude = status('claude', true);
const none = [status('claude', false), status('codex', false)];
const chosen = { companionCli: { cli: 'claude' } as never };
const done = { completedAt: '2026-12-01T10:00:00.000Z' };

describe('brainWord', () => {
  it('a CLI question on screen is asking, whatever else is true', () => {
    expect(brainWord({ statuses: none, settings: {}, asking: true })).toBe('asking');
  });
  it('no CLI installed is none', () => {
    expect(brainWord({ statuses: none, settings: chosen, asking: false })).toBe('none');
  });
  it('CLIs installed but none chosen or proven ("Continue without a brain") is none', () => {
    expect(brainWord({ statuses: [claude], settings: {}, asking: false })).toBe('none');
  });
  it('a chosen CLI that is installed is ready; a proven one with no choice is ready', () => {
    expect(brainWord({ statuses: [claude], settings: chosen, asking: false })).toBe('ready');
    expect(brainWord({ statuses: [claude], settings: { cliProofs: { claude: 'x' } }, asking: false })).toBe('ready');
  });
  it('a chosen CLI that is no longer installed is none', () => {
    expect(brainWord({ statuses: [status('claude', false), status('codex', true)], settings: chosen, asking: false })).toBe('none');
  });
  it('with no detector it reads the settings alone', () => {
    expect(brainWord({ statuses: null, settings: {}, asking: false })).toBe('none');
    expect(brainWord({ statuses: null, settings: chosen, asking: false })).toBe('ready');
  });
});

describe('brainReader', () => {
  it('reads the detector, the settings and the Brain rows of the pool', async () => {
    const rows = [{ role: 'conversation', question: { kind: 'trust', words: 'Trust this folder?' } }];
    const read = brainReader({ detector: { current: async () => [claude] }, settings: () => chosen, rows: () => rows });
    expect(await read()).toBe('asking');
    rows.length = 0;
    expect(await read()).toBe('ready');
  });
  it('a question on another role is not the Brain asking', async () => {
    const read = brainReader({ detector: { current: async () => [claude] }, settings: () => chosen, rows: () => [{ role: 'data', question: { kind: 'trust', words: 'x' } }] });
    expect(await read()).toBe('ready');
  });
  it('a detector that fails reads the settings alone', async () => {
    const current = vi.fn(async () => { throw new Error('PATH unreadable'); });
    expect(await brainReader({ detector: { current }, settings: () => ({}), rows: () => [] })()).toBe('none');
  });
});

describe('wakePhrase (D6: the bare name)', () => {
  it('wake mode is in this build: a desk with wake turned on reads the companion name, bare; a fresh desk has no phrase', () => {
    expect(WAKE_MODE_IN_BUILD).toBe(true);
    expect(wakePhrase({ on: true }, 'desktop', 'Tovar')).toBe('Tovar');
    expect(wakePhrase({ on: true }, 'desktop', '  Ember ')).toBe('Ember');
    expect(wakePhrase(undefined, 'desktop', 'Tovar')).toBeNull();
    expect(wakePhrase({}, 'desktop', 'Tovar')).toBeNull();
  });
  it('follows resolveWakeOn: off by choice, on a stream by default, or with no profile is no phrase', () => {
    expect(wakePhrase({ on: false }, 'desktop', 'Ember')).toBeNull();
    expect(wakePhrase({}, 'streamer', 'Ember')).toBeNull();
    expect(wakePhrase({}, null, 'Ember')).toBeNull();
    expect(wakePhrase({ on: true }, 'streamer', 'Ember')).toBe('Ember');
  });
  it('no name, no phrase; old wake words and "agent"/"bot" are ignored', () => {
    expect(wakePhrase({ on: true }, 'desktop', null)).toBeNull();
    expect(wakePhrase({ on: true }, 'desktop', '   ')).toBeNull();
    expect(wakePhrase({ on: true, words: ['yo'], general: { agent: true } }, 'desktop', 'Ember')).toBe('Ember');
  });
});

describe('talkWord', () => {
  it('by the wake phrase unless the mic was refused; no phrase is typing', () => {
    expect(talkWord({ micRefused: false, wakePhrase: 'Tovar' })).toBe('wake');
    expect(talkWord({ micRefused: true, wakePhrase: 'Tovar' })).toBe('type');
    expect(talkWord({ micRefused: false, wakePhrase: null })).toBe('type');
  });
});

describe('arrivalCard', () => {
  it('a desktop first run just finished: the card, with the daemon\'s words', () => {
    const card = arrivalCard({ profile: 'desktop', onboarding: done }, { brain: 'none', micRefused: true });
    expect(card).toEqual({ companionName: null, talk: 'type', wakePhrase: null, brain: 'none', tray: true });
  });
  it('a fresh desktop reads type, with no phrase (it answers without being named); wake turned on names its companion, bare', () => {
    expect(arrivalCard({ profile: 'desktop', onboarding: done }, { brain: 'ready', name: 'Tovar' }))
      .toMatchObject({ talk: 'type', wakePhrase: null });
    expect(arrivalCard({ profile: 'desktop', onboarding: done }, { brain: 'ready', name: 'Tovar', wake: { on: true } }))
      .toEqual({ companionName: null, talk: 'wake', wakePhrase: 'Tovar', brain: 'ready', tray: true });
    expect(arrivalCard({ profile: 'desktop', onboarding: done }, { brain: 'ready', wake: { on: false } }))
      .toMatchObject({ talk: 'type', wakePhrase: null });
  });
  it('a refused mic reads type and drops the phrase, even with wake on', () => {
    expect(arrivalCard({ profile: 'desktop', onboarding: done }, { brain: 'ready', micRefused: true, wake: { on: true } }))
      .toMatchObject({ talk: 'type', wakePhrase: null });
  });
  it('a streamer never gets it; an unfinished first run neither; a dismissed one neither', () => {
    expect(arrivalCard({ profile: 'streamer', onboarding: done }, { brain: 'ready' })).toBeNull();
    expect(arrivalCard({ profile: 'desktop', onboarding: {} }, { brain: 'ready' })).toBeNull();
    expect(arrivalCard({ profile: 'desktop', onboarding: { ...done, arrivedAt: '2026-12-01T10:01:00.000Z' } }, { brain: 'ready' })).toBeNull();
  });
  it('a re-run finished after the last dismissal owes the card again', () => {
    const rerun = { completedAt: '2026-12-02T09:00:00.000Z', arrivedAt: '2026-12-01T10:01:00.000Z' };
    expect(arrivalCard({ profile: 'desktop', onboarding: rerun }, { brain: 'asking' })?.brain).toBe('asking');
  });
});

describe('brainReader, a pool that cannot list', () => {
  it('reads as not asking, never fails the read', async () => {
    const read = brainReader({ settings: () => ({}), rows: () => { throw new TypeError('list is not a function'); } });
    expect(await read()).toBe('none');
  });
});
