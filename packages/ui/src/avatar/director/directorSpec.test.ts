import { it, expect, expectTypeOf } from 'vitest';
import { ENERGIES, TEST_ENERGIES, energyEntry, resolveDirector, validateDirector } from './directorSpec.ts';
import type { CompanionEnergy } from '@nakama/contracts/avatar';

// Compiles only while `ENERGIES` names every energy the contract declares (type-only; pnpm typecheck is the gate).
expectTypeOf<Exclude<CompanionEnergy, (typeof ENERGIES)[number]>>().toBeNever();

it('Jet data is test-only, inherits Hyper explicitly, and cannot become a public default', () => {
  const raw = { energy: { hyper: { turnDegPerSecond: 90, gapSeconds: [1, 3], intents: { play: { walk: true } } }, jet: { flightDepth: [-0.8, 0.8] } } };
  expect(validateDirector(raw)).toEqual([]);
  expect(ENERGIES).toEqual(['idle', 'calm', 'lively', 'hyper']);
  expect(TEST_ENERGIES).toEqual(['jet']);
  const spec = resolveDirector(raw);
  expect(energyEntry(spec, 'jet')).toBeNull();
  expect(energyEntry(spec, 'jet', true)).toEqual({ ...energyEntry(spec, 'hyper'), flightDepth: [-0.8, 0.8] });
  expect(energyEntry(spec, 'hyper')).toEqual(raw.energy.hyper);
  expect(validateDirector({ energy: { unknown: {} } }).length).toBeGreaterThan(0);
});
