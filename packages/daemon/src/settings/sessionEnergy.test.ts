/**
 * The session's energy (the one-brain path): ONE value with one setter. A voice request the renderer
 * accepted and the Settings control both set it, and every `companionPrefs` sent afterwards carries it, so a
 * renderer that reconnects is not snapped back to the saved default.
 */
import { describe, expect, it } from 'vitest';
import { companionPrefsCommand, defaultCompanionPrefs } from './companionPrefs.js';
import { SessionEnergy } from './sessionEnergy.js';

const saved = (energy: 'idle' | 'calm' | 'lively' | 'hyper' | null) => ({ ...defaultCompanionPrefs(), energy });
const sentTo = (session: SessionEnergy, prefs = saved(null)) => companionPrefsCommand(session.over(prefs), 'streamer').energy;

describe('the session`s energy', () => {
  it('starts from the saved default, and an accepted request is carried by every later companionPrefs', () => {
    const session = new SessionEnergy();
    expect(sentTo(session)).toBe('lively'); // unset: the profile decides, as before
    expect(session.set('hyper')).toBe(true);
    expect(sentTo(session)).toBe('hyper'); // a reconnect's greeting
  });

  it('refuses a name that is not an energy and keeps what it had', () => {
    const session = new SessionEnergy();
    session.set('calm');
    for (const bad of ['jet', 'HYPER', '', undefined, 7, { name: 'hyper' }]) expect(session.set(bad)).toBe(false);
    expect(sentTo(session)).toBe('calm');
  });

  it('over only lays the session`s value on: it never reads a change of the saved energy as a word', () => {
    const session = new SessionEnergy();
    expect(sentTo(session, saved('calm'))).toBe('calm');
    session.set('hyper');
    expect(sentTo(session, { ...saved('calm'), size: 1.4 })).toBe('hyper');
    expect(sentTo(session, saved('idle'))).toBe('hyper'); // a different saved energy alone changes nothing here
    expect(sentTo(session, saved('calm'))).toBe('hyper');
  });

  it('null gives the word back to the saved setting: the Settings save calls it, even for the value already saved', () => {
    const session = new SessionEnergy();
    session.set('lively'); // saved calm, spoken lively
    expect(sentTo(session, saved('calm'))).toBe('lively');
    expect(session.set(null)).toBe(true); // the control set to calm, the value it already shows
    expect(sentTo(session, saved('calm'))).toBe('calm');
  });
});

describe('the session`s energy, told to whoever shows it (energy display syncs)', () => {
  it('current is the energy in force, null while the saved setting decides', () => {
    const session = new SessionEnergy();
    expect(session.current()).toBeNull();
    session.set('idle');
    expect(session.current()).toBe('idle');
    session.set(null);
    expect(session.current()).toBeNull();
  });

  it('onChange fires on a real change only, and a refused name tells no one', () => {
    const session = new SessionEnergy();
    const told: unknown[] = [];
    const off = session.onChange((energy) => told.push(energy));
    session.set('idle'); // the walk: "go idle", accepted by the renderer
    session.set('idle'); // said again: nothing new to show
    session.set('jet');
    session.set(null); // the Settings control takes the word back
    session.set(null);
    expect(told).toEqual(['idle', null]);
    off();
    session.set('hyper');
    expect(told).toEqual(['idle', null]);
  });
});

describe('the session follows the body`s energy report (energy-level-hook)', () => {
  it('a taken energy is the preference a renderer is told; a mood is only what a page shows', () => {
    const session = new SessionEnergy();
    const told: unknown[] = [];
    session.onChange((energy) => told.push(energy));
    session.follow({ mood: 'hyper', taken: 'hyper' }); // a mapped scene's energy, accepted
    expect([session.current(), sentTo(session)]).toEqual(['hyper', 'hyper']);
    session.follow({ mood: 'idle', taken: null }); // the scene hold
    expect([session.current(), sentTo(session)]).toEqual(['idle', 'hyper']);
    session.follow({ mood: 'idle', taken: null }); // stated again: no change
    session.follow({ mood: null, taken: null }); // the body left: the preference is in force
    expect(session.current()).toBe('hyper');
    session.follow({ mood: 'jet', taken: 'HYPER' }); // not energies: unknown, never kept
    expect([session.current(), sentTo(session)]).toEqual(['hyper', 'hyper']);
    expect(told).toEqual(['hyper', 'idle', 'hyper']);
  });
});

describe('"any" is a session energy (B3: the body picks its own level)', () => {
  it('the body`s report of any is read as any, so the page`s row agrees with the state line', () => {
    const session = new SessionEnergy();
    const told: unknown[] = [];
    session.onChange((energy) => told.push(energy));
    session.follow({ mood: 'any', taken: 'any' }); // the Studio's Any, accepted by the renderer
    expect(session.current()).toBe('any');
    session.follow({ mood: 'any', taken: null }); // the state again while it picks: no change
    expect(told).toEqual(['any']);
  });

  it('a renderer is never told any as a level: it gets the saved level, and the live body keeps picking', () => {
    const session = new SessionEnergy();
    session.follow({ mood: 'any', taken: 'any' });
    expect(sentTo(session, saved('calm'))).toBe('calm');
    expect(sentTo(session)).toBe('lively'); // unset: the profile decides
  });

  it('a told level afterwards replaces it', () => {
    const session = new SessionEnergy();
    session.follow({ mood: 'any', taken: 'any' });
    session.follow({ mood: 'hyper', taken: 'hyper' });
    expect([session.current(), sentTo(session)]).toEqual(['hyper', 'hyper']);
    expect(session.set('any')).toBe(true); // the one setter takes it too, and never lays it on a renderer
    expect([session.current(), sentTo(session)]).toEqual(['hyper', 'lively']); // the mood shows until the body reports any
  });
});
