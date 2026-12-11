/**
 * Voice tier gating — the bridge between ENTITLEMENT and the say→VoiceProvider seam. Given a
 * persona's requested VoiceConfig + the current Entitlement, decide the voice tier/provider
 * actually in effect: lite is always allowed; a requested pro/ultra voice falls back to lite
 * (Pocket) when the user isn't entitled — so the co-host always speaks, just
 * at the tier they've earned. The UI shows `downgraded`/`reason` as a gentle upsell hint.
 *
 * Pure — the brain/renderer never learn the entitlement; they just get the resolved tier.
 */
import type { VoiceConfig } from './types.js';
import type { Entitlement } from '../entitlement/entitlement.js';

interface GatedVoice {
  tier: 'lite' | 'pro' | 'ultra';
  provider: 'web-speech' | 'local' | 'cloud';
  /** True when a requested pro/ultra voice was clamped down to lite (not entitled). */
  downgraded: boolean;
  reason?: string;
}

export function gateVoiceConfig(voice: VoiceConfig, ent: Entitlement): GatedVoice {
  const requested = voice.tier ?? 'lite';

  // Lite is always allowed; a pro/ultra request without the pro-voice entitlement degrades.
  if (requested === 'lite' || !ent.has('pro-voice')) {
    const downgraded = requested !== 'lite';
    return {
      tier: 'lite',
      // cloud is never a lite provider → use web-speech; keep web-speech/local as-is.
      provider: voice.provider === 'cloud' ? 'web-speech' : voice.provider,
      downgraded,
      reason: downgraded ? 'pro/ultra voice not entitled — using the lite voice' : undefined,
    };
  }

  // Entitled to pro+: honor the requested tier + provider (cloud needs a BYO key the UI sets up;
  // a pro tier grants cloud-voice, so cloud is allowed here).
  return { tier: requested, provider: voice.provider, downgraded: false };
}
