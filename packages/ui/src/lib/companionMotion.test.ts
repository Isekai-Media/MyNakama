/** Energy, Range and the Showcase readout, in the words the studio, Settings and the OBS tab show. */
import { describe, expect, it } from 'vitest';
import { ENERGY_CHOICES, RANGE_CHOICES, energySentence, formatReadout, offered, shownEnergy, shownRange } from './companionMotion.ts';

describe('the choices', () => {
  it('energy is Idle, Calm, Lively, Hyper (Idle since 5548e38); range is Everywhere, Ground only, Air only', () => {
    expect(ENERGY_CHOICES.map((c) => [c.id, c.label])).toEqual([['idle', 'Idle'], ['calm', 'Calm'], ['lively', 'Lively'], ['hyper', 'Hyper']]);
    expect(RANGE_CHOICES.map((c) => [c.id, c.label])).toEqual([['everywhere', 'Everywhere'], ['ground', 'Ground only'], ['air', 'Air only']]);
  });
});

describe('what the controls show', () => {
  it('unset: the profile default (a stream is lively, a desk calm), and it says it is the default', () => {
    expect(shownEnergy(null, 'streamer')).toEqual({ id: 'lively', isDefault: true, isLive: false });
    expect(shownEnergy(null, 'desktop')).toEqual({ id: 'calm', isDefault: true, isLive: false });
    expect(shownRange(null)).toEqual({ id: 'everywhere', isDefault: true, isLive: false });
  });

  it('chosen: the choice', () => {
    expect(shownEnergy('hyper', 'desktop')).toEqual({ id: 'hyper', isDefault: false, isLive: false });
    expect(shownRange('air')).toEqual({ id: 'air', isDefault: false, isLive: false });
  });
});

describe('the energy in force (energy display syncs)', () => {
  it('red from the walk: saved Hyper, the brain said idle: the row shows Idle, marked live', () => {
    expect(shownEnergy('hyper', 'streamer', 'idle')).toEqual({ id: 'idle', isDefault: false, isLive: true });
  });

  it('live over an unset setting is not the default any more', () => {
    expect(shownEnergy(null, 'streamer', 'hyper')).toEqual({ id: 'hyper', isDefault: false, isLive: true });
  });

  it('a live energy equal to what the setting resolves to is no mark, and none is the setting', () => {
    expect(shownEnergy('calm', 'desktop', 'calm')).toEqual({ id: 'calm', isDefault: false, isLive: false });
    expect(shownEnergy(null, 'streamer', 'lively')).toEqual({ id: 'lively', isDefault: true, isLive: false });
    expect(shownEnergy('calm', 'desktop', null)).toEqual({ id: 'calm', isDefault: false, isLive: false });
  });
});

describe('the Showcase readout', () => {
  it('fps, behaviours a minute, and the work as a share of one core (10 ms of work a second is 1%)', () => {
    expect(formatReadout({ running: true, fps: 29.6, behavioursPerMinute: 17.2, workMsPerSecond: 12 })).toBe('30 fps · 17 behaviours/min · 1.2% of a core');
    expect(formatReadout({ running: true, fps: 0, behavioursPerMinute: 0, workMsPerSecond: 0.4 })).toBe('0 fps · 0 behaviours/min · 0.0% of a core');
  });
});

describe('the energy sentence is the companion\'s own line (finding 11)', () => {
  it('the choices carry a label only: no hand table of sentences', () => {
    for (const c of ENERGY_CHOICES) expect(Object.keys(c).sort()).toEqual(['id', 'label']);
  });
  it('with words, the chosen energy\'s line; with none, nothing (never a winged default)', () => {
    const words = { idle: 'curled up', calm: 'slow walks', lively: 'trots about', hyper: 'zoomies' } as const;
    expect(energySentence(words, 'lively')).toBe('trots about');
    expect(energySentence(null, 'lively')).toBeUndefined();
  });
});

it('the live range: the range in force wins and is marked live (a saved Air only on a fox shows Ground only)', () => {
  expect(shownRange('air', 'ground')).toEqual({ id: 'ground', isDefault: false, isLive: true });
  expect(shownRange(null, 'everywhere')).toEqual({ id: 'everywhere', isDefault: true, isLive: false });
  expect(offered(RANGE_CHOICES, ['ground']).map((c) => c.id)).toEqual(['ground']);
  expect(offered(RANGE_CHOICES, undefined)).toHaveLength(3);
});
