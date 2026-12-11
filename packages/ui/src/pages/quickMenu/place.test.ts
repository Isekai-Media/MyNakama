import { expect, it } from 'vitest';
import { menuKeyAction, menuOrigin } from './place.ts';

it('the menu sits just to the right of the click and stays on the page', () => {
  expect(menuOrigin(100, 80, 800, 600)).toEqual({ x: 112, y: 72 });
  expect(menuOrigin(790, 590, 800, 600)).toEqual({ x: 616, y: 72 });
  expect(menuOrigin(0, 0, 800, 600)).toEqual({ x: 12, y: 8 });
});

it('Escape closes the menu and nothing else does', () => {
  expect(menuKeyAction('Escape')).toBe('close');
  expect(menuKeyAction('Enter')).toBeNull();
  expect(menuKeyAction('a')).toBeNull();
});
