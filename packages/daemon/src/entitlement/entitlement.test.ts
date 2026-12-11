import { describe, it, expect } from 'vitest';
import { Entitlement, PRO_TRIAL_MS, defaultEntitlementState } from './entitlement.js';

const T0 = 1_000_000;

describe('entitlement — tiers, 3-day pro trial, dev override', () => {
  it('lite (free) locks every Pro feature', () => {
    const e = new Entitlement(defaultEntitlementState(), () => T0);
    expect(e.effectiveTier()).toBe('free');
    expect(e.has('pro-voice')).toBe(false);
    expect(e.has('conversation')).toBe(false);
    expect(e.has('push-to-talk')).toBe(false);
  });

  it('owning Pro unlocks Pro features without a trial; Ultra layers on top', () => {
    const pro = new Entitlement({ tier: 'pro' }, () => T0);
    expect(pro.has('pro-voice')).toBe(true);
    expect(pro.has('cloud-voice')).toBe(true);
    const ultra = new Entitlement({ tier: 'ultra' }, () => T0);
    expect(ultra.has('extra-worlds')).toBe(true);
    expect(ultra.effectiveTier()).toBe('ultra');
  });

  it('the 3-day trial activates → grants Pro → expires → reverts to lite', () => {
    let now = T0;
    const e = new Entitlement(defaultEntitlementState(), () => now);
    expect(e.activateTrial().ok).toBe(true);
    expect(e.trialActive()).toBe(true);
    expect(e.effectiveTier()).toBe('pro');
    expect(e.has('conversation')).toBe(true);
    expect(e.trialRemainingMs()).toBe(PRO_TRIAL_MS);

    now = T0 + PRO_TRIAL_MS - 1; // still inside the window
    expect(e.trialActive()).toBe(true);

    now = T0 + PRO_TRIAL_MS + 1; // expired
    expect(e.trialActive()).toBe(false);
    expect(e.effectiveTier()).toBe('free'); // graceful revert
    expect(e.has('pro-voice')).toBe(false);
    expect(e.trialRemainingMs()).toBe(0);
  });

  it('the trial is ONE-TIME (cannot re-activate after use) and not for paid tiers', () => {
    let now = T0;
    const e = new Entitlement(defaultEntitlementState(), () => now);
    e.activateTrial();
    now = T0 + PRO_TRIAL_MS + 10; // expired
    const again = e.activateTrial();
    expect(again.ok).toBe(false);
    expect(again.reason).toMatch(/already used/);

    const pro = new Entitlement({ tier: 'pro' }, () => T0);
    expect(pro.activateTrial().ok).toBe(false); // already paid
  });

  it('dev override forces an effective tier without entitlement (for simulating modes)', () => {
    const e = new Entitlement(defaultEntitlementState(), () => T0);
    e.setDevOverride('ultra');
    expect(e.effectiveTier()).toBe('ultra');
    expect(e.has('extra-worlds')).toBe(true);
    e.setDevOverride(null);
    expect(e.effectiveTier()).toBe('free'); // back to the owned tier
  });

  it('snapshot reports the UI state + survives a round-trip through toJSON', () => {
    const e = new Entitlement(defaultEntitlementState(), () => T0);
    e.activateTrial();
    const snap = e.snapshot();
    expect(snap).toMatchObject({ tier: 'free', effectiveTier: 'pro', trialActive: true, trialUsed: true });
    const e2 = new Entitlement(JSON.parse(JSON.stringify(e.toJSON())), () => T0);
    expect(e2.effectiveTier()).toBe('pro'); // persisted trial restores
  });
});
