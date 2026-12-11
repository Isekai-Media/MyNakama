import { expect, it } from 'vitest';
import { displayLabel, listDisplays, resolveDisplay, type Display } from './displays.ts';

const main: Display = { id: '\\\\.\\DISPLAY1', name: '\\\\.\\DISPLAY1', width: 2560, height: 1440, x: 0, y: 0, scale: 1, primary: true };
const side: Display = { id: '\\\\.\\DISPLAY2', name: '\\\\.\\DISPLAY2', width: 1920, height: 1080, x: 2560, y: 0, scale: 1, primary: false };

it('keeps the saved display while it is connected', () => {
  expect(resolveDisplay('\\\\.\\DISPLAY2', [main, side])).toBe(side.id);
});

it('falls back to the main display when the saved one is gone', () => {
  expect(resolveDisplay('\\\\.\\DISPLAY3', [main, side])).toBe(main.id);
  expect(resolveDisplay(null, [main, side])).toBe(main.id);
});

it('falls back to "the main display" (null) when no display can be listed', () => {
  expect(resolveDisplay('\\\\.\\DISPLAY2', [])).toBeNull();
});

it('labels displays plainly, numbered, the main one marked', () => {
  expect(displayLabel(main, 0)).toBe('Display 1 (2560 × 1440), main');
  expect(displayLabel(side, 1)).toBe('Display 2 (1920 × 1080)');
});

it('outside the desktop app there is no display list', async () => {
  expect(await listDisplays()).toEqual([]);
});
