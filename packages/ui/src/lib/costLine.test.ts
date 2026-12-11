import { expect, it } from 'vitest';
import { costLine } from './costLine.ts';

const role = (id: string, callsToday: number, callsPerHour: number) => ({ id, callsToday, budget: { callsPerHour, maxTokensPerCall: 800 } }) as never;

it('a calm line: the day\'s thoughts and where they stand against the budget, never a scary number', () => {
  expect(costLine([role('watcher', 0, 0), role('brain', 0, 30)])).toBe('Today: no thoughts yet, well within your budget.');
  expect(costLine([role('brain', 1, 30)])).toBe('Today: 1 thought, well within your budget.');
  expect(costLine([role('brain', 12, 30), role('analyst', 3, 6)])).toBe('Today: 15 thoughts, well within your budget.');
});

it('says "close to your budget" once the day\'s calls near the daily ceiling', () => {
  // brain 30/h → 720 a day; three quarters of that is close.
  expect(costLine([role('brain', 600, 30)])).toBe('Today: 600 thoughts, close to your budget.');
});
