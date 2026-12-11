/**
 * The data CLI's two timers against its hourly budget (phase B, the budget
 * check): at both floors the digest and the pass leave a named reserve for the user's own questions, within
 * `DATA_BUDGET`. A floor lowered, or the budget cut, fails here first.
 */
import { describe, expect, it } from 'vitest';
import { DATA_CLI_RESERVE_PER_HOUR, DATA_CLI_TIMER_CHOICES, DATA_CLI_TIMER_LIMITS, readDataCliTimers } from '@nakama/contracts/settings';
import { PASS_EVERY_MS } from '@nakama/contracts/secondBrain';
import { DATA_BUDGET } from '../../brain/agents/roles.js';

describe('the two timers fit the data CLI\'s hourly budget', () => {
  it('(60 ÷ digest floor) + (60 ÷ pass floor) + the reserve is within DATA_BUDGET, and the reserve is at least 3', () => {
    const atFloors = 60 / DATA_CLI_TIMER_LIMITS.digestEveryMin.floor + 60 / DATA_CLI_TIMER_LIMITS.passEveryMin.floor;
    expect(DATA_CLI_RESERVE_PER_HOUR).toBeGreaterThanOrEqual(3);
    expect(atFloors + DATA_CLI_RESERVE_PER_HOUR).toBeLessThanOrEqual(DATA_BUDGET.callsPerHour);
  });

  it('Settings offers no time under a floor: every choice is off or at least both floors', () => {
    const floor = Math.max(DATA_CLI_TIMER_LIMITS.digestEveryMin.floor, DATA_CLI_TIMER_LIMITS.passEveryMin.floor);
    for (const min of DATA_CLI_TIMER_CHOICES) expect(min === 0 || min >= floor, `${min}`).toBe(true);
    expect(DATA_CLI_TIMER_CHOICES).toContain(0); // off is allowed for both
  });

  it('the defaults sit inside their limits, and the pass keeps its ten minutes', () => {
    for (const l of Object.values(DATA_CLI_TIMER_LIMITS)) expect(l.default >= l.floor && l.default <= l.max).toBe(true);
    expect(DATA_CLI_TIMER_LIMITS.passEveryMin.default * 60_000).toBe(PASS_EVERY_MS);
  });
});

describe('a timer is clamped when it is read', () => {
  it('absent or unreadable is the default; 0 is off; under the floor is the floor; past the most is the most', () => {
    expect(readDataCliTimers(undefined)).toEqual({ digestEveryMin: 10, passEveryMin: 10 });
    expect(readDataCliTimers({ digestEveryMin: 'often', passEveryMin: -4 })).toEqual({ digestEveryMin: 10, passEveryMin: 10 });
    expect(readDataCliTimers({ digestEveryMin: 0, passEveryMin: 0 })).toEqual({ digestEveryMin: 0, passEveryMin: 0 });
    expect(readDataCliTimers({ digestEveryMin: 1, passEveryMin: 3 })).toEqual({ digestEveryMin: 10, passEveryMin: 10 });
    expect(readDataCliTimers({ digestEveryMin: 600, passEveryMin: 15.4 })).toEqual({ digestEveryMin: 60, passEveryMin: 15 });
    expect(readDataCliTimers([5, 5])).toEqual({ digestEveryMin: 10, passEveryMin: 10 });
  });
});
