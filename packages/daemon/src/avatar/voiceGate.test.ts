import { describe, it, expect } from 'vitest';
import { gateVoiceConfig } from './voiceGate.js';
import { Entitlement, defaultEntitlementState } from '../entitlement/entitlement.js';
import type { VoiceConfig } from './types.js';

const free = () => new Entitlement(defaultEntitlementState(), () => 0);
const pro = () => new Entitlement({ tier: 'pro' }, () => 0);
const v = (over: Partial<VoiceConfig> = {}): VoiceConfig => ({ enabled: true, provider: 'web-speech', tier: 'lite', ...over });

describe('voice tier gating (entitlement → effective voice)', () => {
  it('lite is always allowed', () => {
    expect(gateVoiceConfig(v({ tier: 'lite' }), free())).toMatchObject({ tier: 'lite', downgraded: false });
  });

  it('a pro voice request on lite entitlement falls back to lite (still speaks)', () => {
    // provider 'local' serves BOTH lite (Pocket) + pro (Chatterbox); a downgrade keeps the
    // local runtime but drops the tier → the resolver picks Pocket (lite), not Chatterbox.
    const g = gateVoiceConfig(v({ tier: 'pro', provider: 'local' }), free());
    expect(g.tier).toBe('lite');
    expect(g.provider).toBe('local'); // Pocket-lite, not Chatterbox-pro
    expect(g.downgraded).toBe(true);
    expect(g.reason).toMatch(/not entitled/);
    // a pro CLOUD request downgrades to web-speech (no lite cloud).
    expect(gateVoiceConfig(v({ tier: 'pro', provider: 'cloud' }), free()).provider).toBe('web-speech');
  });

  it('a pro voice request is HONORED when entitled to pro', () => {
    const g = gateVoiceConfig(v({ tier: 'pro', provider: 'local' }), pro());
    expect(g).toMatchObject({ tier: 'pro', provider: 'local', downgraded: false });
  });

  it('cloud is honored on pro, but is never a lite provider (web-speech instead)', () => {
    expect(gateVoiceConfig(v({ tier: 'pro', provider: 'cloud' }), pro())).toMatchObject({ tier: 'pro', provider: 'cloud' });
    expect(gateVoiceConfig(v({ tier: 'lite', provider: 'cloud' }), free()).provider).toBe('web-speech');
  });

  it('a pro request is honored during an active 3-day trial, then reverts to lite', () => {
    let now = 0;
    const ent = new Entitlement(defaultEntitlementState(), () => now);
    ent.activateTrial();
    expect(gateVoiceConfig(v({ tier: 'pro', provider: 'local' }), ent).tier).toBe('pro');
    now = 4 * 24 * 60 * 60 * 1000; // trial expired
    expect(gateVoiceConfig(v({ tier: 'pro', provider: 'local' }), ent).tier).toBe('lite');
  });

  it('dev override unlocks pro voice without entitlement (for simulating modes)', () => {
    const ent = new Entitlement(defaultEntitlementState(), () => 0);
    ent.setDevOverride('pro');
    expect(gateVoiceConfig(v({ tier: 'pro', provider: 'local' }), ent)).toMatchObject({ tier: 'pro', downgraded: false });
  });
});
