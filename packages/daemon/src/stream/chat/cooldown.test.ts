import { describe, expect, it } from 'vitest';
import { CooldownTracker } from './cooldown.js';
import type { PersonaCooldowns } from '../../personas/types.js';

const CD: PersonaCooldowns = {
  perPersonaSeconds: 45,
  perChatterSeconds: 120,
  globalCapPerHour: 30,
};

describe('CooldownTracker', () => {
  it('allows the first send', () => {
    const t = new CooldownTracker();
    expect(t.check('alice', CD, 0).ok).toBe(true);
  });

  it('blocks a second send within perPersonaSeconds (any chatter)', () => {
    const t = new CooldownTracker();
    t.record('alice', 0);
    const d = t.check('bob', CD, 10_000); // 10s later, different chatter
    expect(d).toMatchObject({ ok: false, reason: 'cooldown_persona' });
    expect(d.retryInMs).toBe(35_000);
  });

  it('allows a send once perPersonaSeconds elapses', () => {
    const t = new CooldownTracker();
    t.record('alice', 0);
    expect(t.check('bob', CD, 45_000).ok).toBe(true);
  });

  it('blocks the same chatter within perChatterSeconds even after persona gap', () => {
    const t = new CooldownTracker();
    t.record('alice', 0);
    // 50s later — persona gap (45s) cleared, but chatter gap (120s) not.
    const d = t.check('alice', CD, 50_000);
    expect(d).toMatchObject({ ok: false, reason: 'cooldown_chatter' });
  });

  it('allows the same chatter after perChatterSeconds', () => {
    const t = new CooldownTracker();
    t.record('alice', 0);
    expect(t.check('alice', CD, 120_000).ok).toBe(true);
  });

  it('enforces the hourly cap', () => {
    const t = new CooldownTracker();
    const cd: PersonaCooldowns = { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 3 };
    t.record('a', 0);
    t.record('b', 1000);
    t.record('c', 2000);
    expect(t.check('d', cd, 3000)).toMatchObject({ ok: false, reason: 'cooldown_hourly' });
  });

  it('says when the hourly cap clears: when its oldest send leaves the window', () => {
    const t = new CooldownTracker();
    const cd: PersonaCooldowns = { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 2 };
    t.record('a', 1000);
    t.record('b', 5000);
    const stopped = t.check('c', cd, 10_000);
    expect(stopped).toEqual({ ok: false, reason: 'cooldown_hourly', retryInMs: 3_600_000 + 1000 - 10_000 });
    expect(t.check('c', cd, 10_000 + stopped.retryInMs!).ok).toBe(false);
    expect(t.check('c', cd, 10_000 + stopped.retryInMs! + 1).ok).toBe(true);
  });

  it('rolls the hourly window forward', () => {
    const t = new CooldownTracker();
    const cd: PersonaCooldowns = { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 2 };
    t.record('a', 0);
    t.record('b', 1000);
    // Both within the hour → blocked.
    expect(t.check('c', cd, 2000).ok).toBe(false);
    // 1h + 1ms after the first send → first drops out of the window → allowed.
    expect(t.check('c', cd, 3_600_001).ok).toBe(true);
  });

  it('treats zero cooldowns as disabled gates', () => {
    const t = new CooldownTracker();
    const cd: PersonaCooldowns = { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 0 };
    t.record('a', 0);
    expect(t.check('a', cd, 1).ok).toBe(true);
  });
});
