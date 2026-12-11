// Finding 4 (2026-11-14): every stream event plays its companion's own celebration. The wire's kind resolves to a
// manifest event (an alias is a protocol name, never a second clip map); a kind the manifest lacks plays the one named
// default; a list of names is the event's variations, taken in turn from one alert to the next.
import { describe, expect, it } from 'vitest';
import { CELEBRATION_DEFAULT, celebrationKind, cueKind, cutsIn, reactionNames } from './celebrations.ts';
import { V2Engine } from './engine.ts';
import { foxClips, foxSkeleton } from './testkit.ts';
import { seededRandom } from '../machine.ts';

const REACTIONS = { follow: 'event_follow', sub: 'event_sub', raid: 'event_raid', cheer: 'event_cheer', mention: 'event_mention' };

describe('celebrationKind', () => {
  it('a manifest event is itself; a wire alias is its event', () => {
    expect(celebrationKind(REACTIONS, 'follow')).toBe('follow');
    for (const k of ['resub', 'giftsub', 'member', 'sub_or_gift']) expect(celebrationKind(REACTIONS, k), k).toBe('sub');
    expect(celebrationKind(REACTIONS, 'host')).toBe('raid');
    for (const k of ['superchat', 'bits']) expect(celebrationKind(REACTIONS, k), k).toBe('cheer');
    expect(celebrationKind(REACTIONS, 'kicks')).toBe('follow');
  });
  it('lean (the follow-up slice): `gift` is no wire kind (no daemon source sends it), so it is no alias: it plays the default', () => {
    expect(celebrationKind(REACTIONS, 'gift')).toBe(CELEBRATION_DEFAULT);
  });
  it('a kind the manifest lacks is the named default; with no default either, nothing', () => {
    expect(CELEBRATION_DEFAULT).toBe('follow');
    expect(celebrationKind(REACTIONS, 'donation')).toBe('follow');
    expect(celebrationKind(REACTIONS, 'hype_train')).toBe('follow');
    expect(celebrationKind({ mention: 'event_mention' }, 'donation')).toBeNull();
    expect(celebrationKind({ donation: 'dance_coin' }, 'donation')).toBe('donation'); // a companion with its own donation dance
  });
  it('a mention stays a mention (never the default): it is a reaction, not an alert', () => {
    expect(celebrationKind({ follow: 'event_follow' }, 'mention')).toBeNull();
  });
});

describe('the wake cue (the mention reaction, reused)', () => {
  it('RED: a wake plays as a mention: its cut-in, never an alert and never the default', () => {
    expect(cueKind('wake')).toBe('mention');
    expect(celebrationKind(REACTIONS, 'wake')).toBe('mention');
    expect(celebrationKind({ follow: 'event_follow' }, 'wake')).toBeNull();
  });
  it('every other kind is itself', () => {
    for (const k of ['mention', 'follow', 'sub', 'resub', 'donation', 'sleep']) expect(cueKind(k), k).toBe(k);
  });
});

describe('the poke (a click on the companion)', () => {
  it('RED: a poke is its own reaction when the manifest has one', () => {
    expect(celebrationKind({ ...REACTIONS, poke: ['mood_surprised'] }, 'poke')).toBe('poke');
  });
  it('RED: without its own, a poke plays the mention\'s reaction', () => {
    expect(celebrationKind(REACTIONS, 'poke')).toBe('mention');
  });
  it('RED: a poke never falls back to the default celebration (a bow, a twirl or a dance)', () => {
    expect(celebrationKind({ follow: 'event_follow' }, 'poke')).toBeNull();
    expect(celebrationKind({ follow: 'event_follow', poke: [] }, 'poke')).toBeNull();
  });
  it('RED: a poke and a mention cut in; an alert does not', () => {
    for (const k of ['poke', 'mention', 'wake']) expect(cutsIn(k), k).toBe(true);
    for (const k of ['follow', 'sub', 'donation']) expect(cutsIn(k), k).toBe(false);
  });
  it('a poke is not a mention on the wire: it keeps its own kind until the manifest is read', () => {
    expect(cueKind('poke')).toBe('poke');
  });
});

describe('the v2 engine plays a poke', () => {
  const engine = async (reactions: Record<string, string | string[]>, air?: Record<string, string | string[]>) => {
    const { man, clips } = await foxClips();
    man.alerts.reactions = reactions;
    if (air) man.alerts.air = air;
    return new V2Engine(man, clips, await foxSkeleton(), { random: seededRandom(3) });
  };

  it('RED: mention\'s reaction when the manifest has no poke, and nothing (never the default) with neither', async () => {
    const e = await engine({ follow: 'event_follow', mention: 'event_mention' });
    expect(e.alert('poke')).toMatchObject({ outcome: 'playing', clip: 'event_mention' });
    const f = await engine({ follow: 'event_follow' });
    expect(f.alert('poke')).toEqual({ outcome: 'unknown' });
  });

  it('RED: its own reaction when the manifest names one', async () => {
    const e = await engine({ follow: 'event_follow', mention: 'event_mention', poke: 'event_cheer' });
    expect(e.alert('poke')).toMatchObject({ outcome: 'playing', clip: 'event_cheer' });
  });
});

describe('reactionNames', () => {
  it('a name is one variation; a list is its variations; nothing is none', () => {
    expect(reactionNames('event_follow')).toEqual(['event_follow']);
    expect(reactionNames(['a', 'b'])).toEqual(['a', 'b']);
    expect(reactionNames(undefined)).toEqual([]);
  });
});

describe('the v2 engine plays each event its own way', () => {
  const engine = async (reactions?: Record<string, string | string[]>) => {
    const { man, clips } = await foxClips();
    if (reactions) man.alerts.reactions = reactions;
    return new V2Engine(man, clips, await foxSkeleton(), { random: seededRandom(3) });
  };
  const until = (e: V2Engine) => { for (let f = 0; f < 600 && e.state.reacting; f++) e.update(1 / 60); };

  it('an alias plays its event; a missing kind plays the default; a mention without its own clip plays nothing', async () => {
    // The alias rule on the reactions it was written for: the shipped fox (package 1.1.0) names `giftsub` itself, so it
    // needs no alias; one name per kind, and no giftsub or superchat of its own.
    const e = await engine({ follow: 'event_follow', sub: 'event_sub', raid: 'event_raid', cheer: 'event_cheer', mention: 'event_mention' });
    // Each answer carries the alert's own `seq` (manifest-moods): the first alert is 1, the next 2.
    expect(e.alert('giftsub')).toEqual({ outcome: 'playing', clip: 'event_sub', seq: 1 });
    until(e);
    expect(e.alert('donation')).toEqual({ outcome: 'playing', clip: 'event_follow', seq: 2 });
    const f = await engine({ follow: 'event_follow' });
    expect(f.alert('mention')).toEqual({ outcome: 'unknown' });
  });

  it('a list of variations is taken in turn, one alert to the next, then round again', async () => {
    const e = await engine({ follow: ['event_follow', 'event_cheer', 'event_raid'] });
    const played: string[] = [];
    for (let i = 0; i < 4; i++) { played.push(e.alert('follow').clip!); until(e); }
    expect(played).toEqual(['event_follow', 'event_cheer', 'event_raid', 'event_follow']);
  });
});
