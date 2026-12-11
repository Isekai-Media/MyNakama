/** The Companion Studio's rules: the true frame's scale, the preview link, lighting, and how movements read. */
import { describe, expect, it } from 'vitest';
import { profileSnapshot } from '../shell/moduleSnapshot.fixture.ts';
import { LIGHTING, fitScale, formatBytes, movementGroups, movementLabel, previewLink, studioTabs } from './companionStudio.ts';

describe('the OBS preview is the overlay at the stage size, scaled to fit', () => {
  it('fits the whole stage inside the box, keeping its aspect', () => {
    expect(fitScale({ width: 960, height: 900 }, { width: 1920, height: 1080 })).toBe(0.5);
    expect(fitScale({ width: 2000, height: 540 }, { width: 1920, height: 1080 })).toBe(0.5);
    expect(fitScale({ width: 3840, height: 2160 }, { width: 1280, height: 720 })).toBe(3);
  });

  it('an unmeasured box or stage shows nothing rather than a broken frame', () => {
    expect(fitScale({ width: 0, height: 900 }, { width: 1920, height: 1080 })).toBe(0);
    expect(fitScale({ width: 900, height: 900 }, { width: 0, height: 0 })).toBe(0);
  });

  it('the preview loads the very overlay link, marked as the preview (never a second set of bounds)', () => {
    expect(previewLink('http://127.0.0.1:3737/overlay/avatar?persona=tovar&world=obs_stage')).toBe(
      'http://127.0.0.1:3737/overlay/avatar?persona=tovar&world=obs_stage&preview=1',
    );
    expect(previewLink('http://127.0.0.1:3737/overlay/avatar')).toBe('http://127.0.0.1:3737/overlay/avatar?preview=1');
  });
});

describe('lighting', () => {
  it('follows the clock first, then dawn, noon, dusk and night as fixed hours', () => {
    expect(LIGHTING.map((l) => [l.id, l.hour])).toEqual([['clock', null], ['dawn', 6.5], ['noon', 12], ['dusk', 18.5], ['night', 22]]);
  });
});

describe('movements', () => {
  it('reads a clip name as words, a posture change as an arrow', () => {
    expect(movementLabel('tail_flick')).toBe('Tail flick');
    expect(movementLabel('stand_to_sit')).toBe('Stand → sit');
    expect(movementLabel('turn_in_place_left_90')).toBe('Turn in place left 90');
  });

  it('groups them as the package has them: stays, moves, changes; an empty group is left out', () => {
    const groups = movementGroups([
      { name: 'stand_idle', kind: 'stay', loop: true },
      { name: 'tail_flick', kind: 'move', loop: false },
      { name: 'sit_idle', kind: 'stay', loop: true },
    ]);
    expect(groups.map((g) => [g.title, g.items.map((m) => m.name)])).toEqual([
      ['Stays', ['stand_idle', 'sit_idle']],
      ['Moves', ['tail_flick']],
    ]);
  });
});

describe('the model', () => {
  it('a size on disk in plain units; unknown says so', () => {
    expect(formatBytes(74_945_940)).toBe('71.5 MB');
    expect(formatBytes(2048)).toBe('2 KB');
    expect(formatBytes(null)).toBe('unknown');
  });
});

describe('tabs', () => {
  it('the OBS tab needs the OBS overlay: a streamer gets it; a desktop user, an unchosen install and an unread daemon do not', () => {
    expect(studioTabs(profileSnapshot('streamer')).map((t) => t.id)).toEqual(['movements', 'spellbook', 'model', 'effects', 'obs']);
    for (const profile of ['desktop', null, undefined] as const) {
      expect(studioTabs(profileSnapshot(profile)).map((t) => t.id)).toEqual(['movements', 'spellbook', 'model', 'effects']);
    }
  });
});
