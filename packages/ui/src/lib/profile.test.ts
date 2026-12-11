import { expect, it } from 'vitest';
import { COMING_SOON, PROFILE_CHOICES, desktopSettingsLocked, profileAvailable } from './profile.ts';
import * as profileModule from './profile.ts';

it('offers the two profiles, each with one plain sentence and no species named', () => {
  expect(PROFILE_CHOICES.map((c) => c.id)).toEqual(['streamer', 'desktop']);
  for (const choice of PROFILE_CHOICES) {
    expect(choice.sentence.trim().split(/[.!?](\s|$)/).filter((s) => s.trim()).length).toBe(1);
    expect(choice.sentence.toLowerCase()).not.toContain('dragon');
  }
});

it('asks no surface about the profile: the old streamer-surface gate is gone (desktop mode C2)', () => {
  expect('showsStreamerSurfaces' in profileModule).toBe(false);
  expect('visibleNav' in profileModule).toBe(false);
});

const snap = (profile: 'streamer' | 'desktop' | null, desktop?: boolean) => ({
  profile, profiles: ['streamer', 'desktop'] as const, modules: [],
  ...(desktop === undefined ? {} : { choices: [{ id: 'streamer' as const, available: true }, { id: 'desktop' as const, available: desktop }] }),
});

it('the UI keeps no flag: whether desktop is offered is the daemon\'s answer', () => {
  expect('DESKTOP_MODE_AVAILABLE' in profileModule).toBe(false);
  expect(COMING_SOON).toBe('Coming soon');
  expect(profileAvailable(snap('streamer', true), 'desktop')).toBe(true);
  expect(profileAvailable(snap('streamer', false), 'desktop')).toBe(false);
  expect(profileAvailable(snap('streamer', false), 'streamer')).toBe(true);
});

it('nothing can be picked before the daemon answers; an older daemon (no choices) offers streamer only', () => {
  expect(profileAvailable(undefined, 'streamer')).toBe(false);
  expect(profileAvailable(undefined, 'desktop')).toBe(false);
  expect(profileAvailable(snap('streamer'), 'streamer')).toBe(true);
  expect(profileAvailable(snap('streamer'), 'desktop')).toBe(false);
});

it('the desktop settings are locked unless the daemon offers desktop or desktop is the saved profile', () => {
  expect(desktopSettingsLocked(snap('streamer', true))).toBe(false);
  expect(desktopSettingsLocked(snap('streamer', false))).toBe(true);
  expect(desktopSettingsLocked(snap('desktop', false))).toBe(false);
  expect(desktopSettingsLocked(undefined)).toBe(true);
});

// Overnight F: the ONE reading of "streamer is set up" and "streaming now", and the facts carried on profile.changed.
import { STREAMER_HUB, afterProfileChanged, streamerFacts } from './profile.ts';
import { factsSnapshot, profileSnapshot } from '../shell/moduleSnapshot.fixture.ts';
import { surfaceShown } from '@nakama/contracts/modules';

it('reads the two streamer facts from the daemon\'s facts, and both are false before it answers', () => {
  expect(streamerFacts(undefined)).toEqual({ setUp: false, streamingNow: false });
  expect(streamerFacts(factsSnapshot({ streamerSetUp: false, streamingNow: false }))).toEqual({ setUp: false, streamingNow: false });
  expect(streamerFacts(factsSnapshot({ streamerSetUp: true, streamingNow: false }))).toEqual({ setUp: true, streamingNow: false });
  expect(streamerFacts(factsSnapshot({ streamerSetUp: true, streamingNow: true }))).toEqual({ setUp: true, streamingNow: true });
  // Streaming is never on without the setup, whatever a stale answer says.
  expect(streamerFacts(factsSnapshot({ streamerSetUp: false, streamingNow: true })).streamingNow).toBe(false);
});

it('a daemon older than the facts: the streamer profile is set up and streaming, desktop and no choice are neither', () => {
  expect(streamerFacts(profileSnapshot('streamer'))).toEqual({ setUp: true, streamingNow: true });
  expect(streamerFacts(profileSnapshot('desktop'))).toEqual({ setUp: false, streamingNow: false });
  expect(streamerFacts(profileSnapshot(null))).toEqual({ setUp: false, streamingNow: false });
});

it('"set up" is the same answer the Streamer nav entry and route give, so a screen and its nav never disagree', () => {
  for (const snapshot of [undefined, profileSnapshot('streamer'), profileSnapshot('desktop'),
    factsSnapshot({ streamerSetUp: true, streamingNow: false }), factsSnapshot({ streamerSetUp: false, streamingNow: false })]) {
    expect(streamerFacts(snapshot).setUp).toBe(surfaceShown(snapshot, { needs: STREAMER_HUB }));
  }
});

it('a profile.changed with facts lays them over the last answer, so a flip lands with no re-read', () => {
  const before = factsSnapshot({ streamerSetUp: true, streamingNow: true });
  const facts = { streamerSetUp: true, streamingNow: false, streamDrawIn: 'obs-scene' } as const;
  const after = afterProfileChanged(before, { profile: 'desktop', facts });
  expect(after).toEqual({ ...before, profile: 'desktop', facts });
  expect(streamerFacts(after)).toEqual({ setUp: true, streamingNow: false });
  // Nothing to lay it on, or no facts sent: the caller moves the profile alone.
  expect(afterProfileChanged(undefined, { profile: 'desktop', facts })).toBeUndefined();
  expect(afterProfileChanged(before, { profile: 'desktop' })).toBeUndefined();
});
