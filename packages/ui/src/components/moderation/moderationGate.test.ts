import { expect, it } from 'vitest';
import { PLATFORM_MODERATION_SHOWN, platformModerationShown } from './moderationGate.ts';

// The Timeout, Ban and Delete on the platform actions ship hidden, behind one gate.
it('ships with the moderation gate off', () => {
  expect(PLATFORM_MODERATION_SHOWN).toBe(false);
  expect(platformModerationShown()).toBe(false);
});
