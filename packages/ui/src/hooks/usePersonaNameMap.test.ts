import { expect, it } from 'vitest';
import { personaShownName } from './usePersonaNameMap.ts';

it('a renamed persona reads as its display name, then its name, and its id only when it has neither', () => {
  expect(personaShownName({ id: 'wren', name: 'Wren Ashdown', displayName: 'DragyBot' })).toBe('DragyBot');
  expect(personaShownName({ id: 'wren', name: 'DragyBot', displayName: '' })).toBe('DragyBot');
  expect(personaShownName({ id: 'wren', name: '', displayName: '' })).toBe('wren');
});
