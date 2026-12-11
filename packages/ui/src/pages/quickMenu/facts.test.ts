import { expect, it } from 'vitest';
import { menuFacts } from './facts.ts';

it('no Brain is the onboarding word none, and a missing package is not a flier by itself', () => {
  expect(menuFacts('none', true, null)).toEqual({ noBrain: true, canSend: true, unread: false, manifest: null });
  expect(menuFacts('ready', false, { energy: {} }, false).noBrain).toBe(false);
  expect(menuFacts(undefined, false, null, true)).toMatchObject({ noBrain: false, unread: true });
});
