// The user's size setting (Settings → first screen, the app): `companion.prefs.size`, 0.5 to 2, 1 = the species'
// natural size (`behaviour.stage.heightPx`). A live multiplier on every presenter, the bounds recomputed as on a resize,
// the contract's clamp (24 px to half the stage height) holding.
import { describe, it, expect } from 'vitest';
import { sizeFromEvent, sizeFromSettings, clampSize } from './sizePref.ts';

describe('reading the size preference', () => {
  it('from GET /api/settings and from a companion.prefs event; anything else is not a size', () => {
    expect(sizeFromSettings({ settings: { companion: { size: 1.5 } } })).toBe(1.5);
    expect(sizeFromSettings({ settings: {} })).toBeNull();
    expect(sizeFromSettings(null)).toBeNull();
    expect(sizeFromEvent({ type: 'companion.prefs', prefs: { size: 0.75 } })).toBe(0.75);
    expect(sizeFromEvent({ type: 'chat.message', prefs: { size: 2 } })).toBeNull();
    expect(sizeFromEvent('not json')).toBeNull();
  });
  it('clamps to 0.5 .. 2 (the setting\'s own range); a non-number is 1', () => {
    expect(clampSize(5)).toBe(2);
    expect(clampSize(0.1)).toBe(0.5);
    expect(clampSize(Number.NaN)).toBe(1);
  });
});
