/**
 * Local-first ENTITLEMENT (s-entitlement-gate) — indie-friendly, no heavy DRM. Decides what
 * the app may unlock RIGHT NOW: feature flags by tier (lite=free / pro / ultra) + a one-time
 * 3-DAY PRO TRIAL state machine (activate → unlock all Pro features → expiry → graceful revert
 * to lite) + a DEV OVERRIDE so we can simulate any tier WITHOUT entitlement while building.
 *
 * Gates the Pro/Ultra unlocks: premium voice packs + Chatterbox/cloud TTS, conversation +
 * push-to-talk STT, AI alert lines, the Data Scientist role, extra worlds/props, custom FX.
 * Pure + deterministic (inject `now`) so the state machine is fully unit-testable.
 */

import type { Tier } from '@nakama/contracts/entitlement';
export type { Tier } from '@nakama/contracts/entitlement';

type Feature =
  | 'pro-voice' // local-expressive (Chatterbox) provider
  | 'cloud-voice' // ElevenLabs/Grok via BYO key
  | 'premium-voice-packs' // pro voice packs
  | 'ai-alert-lines' // AI-generated alert lines from a seed
  | 'conversation' // two-way conversation mode
  | 'push-to-talk' // STT voice-in
  | 'data-scientist' // auto-M + stream summary
  | 'extra-worlds' // ultra worlds/props
  | 'custom-fx'; // tear FX, flicker, etc.

export interface EntitlementState {
  /** The OWNED base tier (what the user actually has, ignoring trial/override). */
  tier: Tier;
  /** A one-time Pro trial; presence means it was used (active or expired). */
  trial?: { startedAt: number; durationMs: number };
  /** Dev toggle — force an effective tier without entitlement (testing only; never in prod). */
  devOverride?: Tier | null;
}

export const PRO_TRIAL_MS = 3 * 24 * 60 * 60 * 1000; // 3 days

const TIER_RANK: Record<Tier, number> = { free: 0, pro: 1, ultra: 2 };

/** Minimum tier each feature needs. (Cloud voice is Pro; ultra layers fidelity on top.) */
const FEATURE_MIN_TIER: Record<Feature, Tier> = {
  'pro-voice': 'pro',
  'cloud-voice': 'pro',
  'premium-voice-packs': 'pro',
  'ai-alert-lines': 'pro',
  conversation: 'pro',
  'push-to-talk': 'pro',
  'data-scientist': 'pro',
  'extra-worlds': 'pro',
  'custom-fx': 'pro',
};

const higher = (a: Tier, b: Tier): Tier => (TIER_RANK[a] >= TIER_RANK[b] ? a : b);

export class Entitlement {
  constructor(
    private readonly state: EntitlementState,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** Is the one-time Pro trial currently within its window? */
  trialActive(): boolean {
    const t = this.state.trial;
    return !!t && this.now() - t.startedAt < t.durationMs;
  }

  /** ms left on an active trial (0 if none/expired). */
  trialRemainingMs(): number {
    const t = this.state.trial;
    if (!t) return 0;
    return Math.max(0, t.durationMs - (this.now() - t.startedAt));
  }

  /** The tier in EFFECT now: dev override > active trial (grants Pro) > owned tier. */
  effectiveTier(): Tier {
    if (this.state.devOverride) return this.state.devOverride;
    if (this.trialActive()) return higher(this.state.tier, 'pro');
    return this.state.tier; // trial expired → graceful revert to the owned tier (lite)
  }

  /** Is `feature` unlocked under the current effective tier? */
  has(feature: Feature): boolean {
    return TIER_RANK[this.effectiveTier()] >= TIER_RANK[FEATURE_MIN_TIER[feature]];
  }

  /** Activate the one-time Pro trial. Fails if already Pro+ or the trial was already used. */
  activateTrial(): { ok: boolean; reason?: string } {
    if (this.state.tier !== 'free') return { ok: false, reason: 'already on a paid tier' };
    if (this.state.trial) return { ok: false, reason: 'pro trial already used' };
    this.state.trial = { startedAt: this.now(), durationMs: PRO_TRIAL_MS };
    return { ok: true };
  }

  /** Set the OWNED tier (e.g. after a purchase). */
  setTier(tier: Tier): void {
    this.state.tier = tier;
  }

  /** Dev-only: force an effective tier (or `null` to clear) to simulate all modes. */
  setDevOverride(tier: Tier | null): void {
    this.state.devOverride = tier;
  }

  /** A UI-friendly summary (for Settings + Mission Control). */
  snapshot(): {
    tier: Tier;
    effectiveTier: Tier;
    trialActive: boolean;
    trialRemainingMs: number;
    trialUsed: boolean;
    devOverride: Tier | null;
  } {
    return {
      tier: this.state.tier,
      effectiveTier: this.effectiveTier(),
      trialActive: this.trialActive(),
      trialRemainingMs: this.trialRemainingMs(),
      trialUsed: !!this.state.trial,
      devOverride: this.state.devOverride ?? null,
    };
  }

  /** The persistable state (store in Settings). */
  toJSON(): EntitlementState {
    return this.state;
  }
}

export function defaultEntitlementState(): EntitlementState {
  return { tier: 'free', devOverride: null };
}
