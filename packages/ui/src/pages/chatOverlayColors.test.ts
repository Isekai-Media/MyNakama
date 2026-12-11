import { describe, expect, it } from 'vitest';
import { nameColor, contrastRatio, CONTRAST_BACKGROUNDS, haloContrast, compositeColor, MIN_KEEP_OPACITY } from './chatOverlayColors.ts';

describe('overlay name colour boundary', () => {
  it('preserves an accessible Twitch hex and expands shorthand', () => {
    expect(nameColor('viewer', 'twitch', '#ABCDEF')).toBe('#abcdef');
    expect(nameColor('viewer', 'twitch', '#fff')).toBe('#ffffff');
  });
  it('rejects CSS, alpha, invalid hex and non-Twitch supplied colours', () => {
    const fallback = nameColor('viewer', 'twitch');
    for (const color of ['red', '#fff; background:url(x)', '#ffff', '#11223344', '#gggggg']) {
      expect(nameColor('viewer', 'twitch', color)).toBe(fallback);
    }
    expect(nameColor('viewer', 'kick', '#ffffff')).toBe(fallback);
    expect(nameColor('viewer', 'youtube', '#ffffff')).toBe(fallback);
  });
  it('hashes the name stably, with varied colours', () => {
    expect(nameColor('Viewer', 'twitch')).toBe(nameColor('viewer', 'kick'));
    expect(new Set(['alice', 'bob', 'carol', 'dan'].map(n => nameColor(n, 'kick'))).size).toBeGreaterThan(2);
  });
  it.each(['dark', 'light'] as const)('meets 4.5:1 against the %s text halo', theme => {
    for (const color of ['#000', '#fff', '#9146ff', '#ff0000', '#00ff00', '#0000ff', undefined]) {
      expect(contrastRatio(nameColor('viewer', 'twitch', color, theme), CONTRAST_BACKGROUNDS[theme])).toBeGreaterThanOrEqual(4.5);
    }
    for (let i = 0; i < 100; i++) {
      expect(contrastRatio(nameColor(`viewer${i}`, 'kick', undefined, theme), CONTRAST_BACKGROUNDS[theme])).toBeGreaterThanOrEqual(4.5);
    }
  });
  it.each(['dark', 'light'] as const)('retains AA text/halo contrast through the %s keep ramp on light and dark games', theme => {
    for (const background of ['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#ffff00', '#ff00ff', '#00ffff']) {
      for (const opacity of [MIN_KEEP_OPACITY, 0.9, 1]) {
        const halo = compositeColor(CONTRAST_BACKGROUNDS[theme], background, opacity);
        for (const supplied of ['#000', '#fff', '#9146ff', '#ff0000', '#00ff00', '#0000ff', undefined]) {
          const color = nameColor('viewer', 'twitch', supplied, theme);
          expect(haloContrast(color, theme)).toBeGreaterThanOrEqual(4.5);
          expect(contrastRatio(compositeColor(color, background, opacity), halo)).toBeGreaterThanOrEqual(4.5);
        }
        expect(contrastRatio(compositeColor(theme === 'dark' ? '#f4f7fa' : '#17222b', background, opacity), halo)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
