/** The left panel: Companions replaces Avatar (2026-10-16), and no entry says "avatar". */
import { expect, it } from 'vitest';
import { activeNav, NAV } from './nav.ts';
import { STREAMER_HUB } from './profile.ts';

it('lists Companions at /companions, and nothing the user reads says avatar', () => {
  expect(NAV.map((n) => [n.label, n.to])).toContainEqual(['Companions', '/companions']);
  for (const n of NAV) expect(`${n.label} ${n.hint ?? ''} ${n.to}`).not.toMatch(/avatar/i);
});

it('every entry has a kit icon, and no two entries share an address', () => {
  for (const n of NAV) expect(n.icon, n.label).toBeTruthy();
  expect(new Set(NAV.map((n) => n.to)).size).toBe(NAV.length);
});

it('lights the entry an address belongs to: home only at the root, a section for its own pages, none for a stray address', () => {
  expect(activeNav('/', NAV)).toBe('/');
  expect(activeNav('/personas', NAV)).toBe('/personas');
  expect(activeNav('/personas/tovar/cli', NAV)).toBe('/personas');
  expect(activeNav('/settings/more/voice/', NAV)).toBe('/settings');
  expect(activeNav('/companions/humanoid', NAV)).toBe('/companions');
  expect(activeNav('/personasx', NAV)).toBeNull();
  expect(activeNav('/nowhere', NAV)).toBeNull();
});

it('only the Streamer entry asks for a module, and it asks for the streamer hub, not the profile (desktop mode C2)', () => {
  expect(NAV.filter((n) => n.needs !== undefined).map((n) => [n.to, n.needs])).toEqual([['/streamer', STREAMER_HUB]]);
  for (const n of NAV) expect(n).not.toHaveProperty('streamerOnly');
});
