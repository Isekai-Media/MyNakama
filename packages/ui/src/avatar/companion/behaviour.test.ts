import { it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { readCompanion, validateBehaviour, validateTurning } from './behaviour.ts';

const card = () => JSON.parse(readFileSync(new URL('../../../../../packages/ui/src/avatar/companion/fixtures/legacy-d3/creature.json', import.meta.url), 'utf8'));
it('retires maxBankDeg without refusing old cards, with one load-time diagnostic', () => {
  const c = card(); delete c.behaviour.turning.lean.maxBankDeg;
  expect(validateTurning(c.behaviour.turning)).toEqual([]);
  const warn = vi.fn(); expect(readCompanion(c, warn).data).not.toBeNull(); expect(warn).not.toHaveBeenCalled();
  c.behaviour.turning.lean.maxBankDeg = 'deprecated and ignored';
  expect(validateTurning(c.behaviour.turning)).toEqual([]);
  expect(readCompanion(c, warn).data).not.toBeNull();
  expect(warn).toHaveBeenCalledTimes(1);
  expect(warn.mock.calls[0]![0]).toMatch(/maxBankDeg.*deprecated.*ignored/);
});
it('rejects an invalid air extension and ships disabled Jet with no retired key', () => {
  const c = card();
  expect(c.behaviour.turning.lean).not.toHaveProperty('maxBankDeg');
  expect(c.behaviour.air).toMatchObject({ version: 1, enabled: false });
  expect(validateBehaviour(c.behaviour)).toEqual([]);
  c.behaviour.air = { version: 1, enabled: true };
  expect(validateBehaviour(c.behaviour).join()).toMatch(/behaviour.air/);
});
