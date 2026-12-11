import { expect, it, vi } from 'vitest';
import { companionGate, type CompanionCliDetector } from './companion.js';
import type { CompanionCliStatus } from './companionTypes.js';

const available = { id: 'codex', installed: true, launchable: true } as CompanionCliStatus;
const persona = { cli: { command: 'claude', args: [], cwd: null, env: {} } };
it('fresh self-check detection refuses a removed inherited CLI despite a usable cached version', async () => {
  const current = vi.fn(async () => [available]);
  const refresh = vi.fn(async () => [{ ...available, installed: false, launchable: false }]);
  const gate = companionGate({ current, refresh } as unknown as CompanionCliDetector,
    () => ({ cli: 'codex', model: null, effort: null }));
  expect(await gate(persona, true)).toContain('No supported AI CLI');
  expect(refresh).toHaveBeenCalledOnce();
});
it('validates inherited model and effort without changing them or selecting defaults', async () => {
  const choice = { cli: 'codex' as const, model: 'removed-model', effort: 'ultra' };
  const detector = { current: async () => [available], refresh: async () => [available] } as unknown as CompanionCliDetector;
  expect(await companionGate(detector, () => choice)(persona, true)).toContain('removed-model');
  expect(choice).toEqual({ cli: 'codex', model: 'removed-model', effort: 'ultra' });
});
it('keeps explicit model validation with the conversation catalog instead of the Settings static list', async () => {
  const detector = { current: async () => [available], refresh: async () => [available] } as unknown as CompanionCliDetector;
  const gate = companionGate(detector, () => ({ cli: 'claude', model: null, effort: null }));
  expect(await gate({ ...persona, brain: { provider: 'codex', model: 'cache-model', effort: 'high' } }, true)).toBeNull();
});
