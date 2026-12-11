/** Whether heard-but-not-said lines are saved (desktop mode): memory saving on, and "Save everything heard" on, unset
 *  the profile decides (on on a stream and on an undecided install, as before; off at a desk). */
import { describe, expect, it } from 'vitest';
import { heardSaving, memorySaving } from './location.js';

describe('heardSaving', () => {
  it('unset, the profile decides: a stream, a legacy file and an undecided install keep everything heard; a desk does not', () => {
    expect(heardSaving({ profile: 'streamer' })).toBe(true);
    expect(heardSaving({})).toBe(true);
    expect(heardSaving({ profile: null })).toBe(true);
    expect(heardSaving({ profile: 'desktop' })).toBe(false);
    expect(heardSaving({ profile: 'desktop', conversation: {} })).toBe(false);
  });

  it('a stored choice wins over the profile', () => {
    expect(heardSaving({ profile: 'desktop', conversation: { saveHeard: true } })).toBe(true);
    expect(heardSaving({ profile: 'streamer', conversation: { saveHeard: false } })).toBe(false);
  });

  it('memory.save off stops it whatever the switch says, and the switch never touches memory.save', () => {
    expect(heardSaving({ profile: 'streamer', memory: { save: false } })).toBe(false);
    expect(heardSaving({ profile: 'desktop', memory: { save: false }, conversation: { saveHeard: true } })).toBe(false);
    expect(memorySaving({ memory: { save: true } })).toBe(true);
  });
});
