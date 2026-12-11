import { describe, expect, it } from 'vitest';
import { IdleCycle, type IdleSpec } from './idleCycle.ts';
import { energyEntry, resolveDirector, validateDirector } from './directorSpec.ts';

const spec: IdleSpec = { lapSeconds: 60, restSeconds: 300, wakeEverySeconds: 90, wakeSeconds: 8, sleepPosture: 'sleep', sitPosture: 'sit' };
describe('Idle movement cycle', () => {
  it('rests for five minutes, flies one minute, then starts a fresh rest', () => {
    const c = new IdleCycle(spec);
    expect(c.update(0, false)).toBe('sleep');
    expect(c.update(299, false)).not.toBe('lap');
    expect(c.update(1, false)).toBe('lap');
    expect(c.update(59, false)).toBe('lap');
    expect(c.update(1, false)).toBe('sleep');
  });
  it('wakes briefly to sit, then sleeps again', () => {
    const c = new IdleCycle(spec);
    expect(c.update(90, false)).toBe('sit');
    expect(c.update(8, false)).toBe('sleep');
  });
  it('an event suspends the cycle and completion starts another rest, even during the lap', () => {
    const c = new IdleCycle(spec);
    c.update(300, false);
    expect(c.update(20, true)).toBe('event');
    expect(c.update(1, false)).toBe('sleep');
    expect(c.update(299, false)).not.toBe('lap');
    expect(c.update(1, false)).toBe('lap');
  });
  it('applies overrides only when set and validates data including public Idle and test-only Jet', () => {
    const c = new IdleCycle(spec);
    c.setPreferences({ lapSeconds: 2, restSeconds: 5 });
    expect(c.update(5, false)).toBe('lap');
    expect(c.update(2, false)).toBe('sleep');
    c.setPreferences({ lapSeconds: null, restSeconds: null });
    expect(c.update(5, false)).toBe('sleep');
    expect(validateDirector({ energy: { idle: { idle: spec } } })).toEqual([]);
    expect(validateDirector({ energy: { idle: { idle: { ...spec, lapSeconds: 0 } } } }).join()).toMatch(/lapSeconds/);
    expect(energyEntry(resolveDirector({ energy: { jet: {} } }), 'jet')).toBeNull();
  });
});
