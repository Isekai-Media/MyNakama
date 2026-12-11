// One dragon source, frozen contract 1: each page's socket names its kind from the
// page URL, so the daemon can tell the studio's preview from the OBS source and the desktop presenter.
import { describe, it, expect } from 'vitest';
import { socketKind } from './socketKind.ts';

describe('socketKind', () => {
  it.each([
    ['?persona=d3&preview=1', 'preview'],          // the studio's iframe (and its Pop out)
    ['?preview=1&world=obs_stage_facecam', 'preview'],
    ['?stage=desktop', 'presenter'],               // the desktop presenter window
    ['?persona=d3&stage=desktop', 'presenter'],
    ['?persona=d3', 'overlay'],                    // an OBS browser source
    ['?persona=d3&world=obs_stage_wood', 'overlay'],
    ['', 'overlay'],                               // any plain overlay link
    ['?preview=0', 'overlay'],
    ['?stage=obs', 'overlay'],
  ] as const)('the overlay page at %s is a %s', (search, kind) => {
    expect(socketKind('overlay', search)).toBe(kind);
  });

  it('the Studio\'s own canvas stays the studio, whatever its URL says', () => {
    expect(socketKind('studio', '?preview=1')).toBe('studio');
    expect(socketKind('studio', '?stage=desktop')).toBe('studio');
  });
});
