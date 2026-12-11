import { useEffect, useState } from 'react';
import {
  getEntitlement,
  setDevOverride,
  activateTrial,
  type EntitlementSnapshot,
  type EntitlementTier,
} from '../api/entitlement.ts';

/** Dev-toggle options: "Auto" clears the override (entitlement decides); the rest force a tier. */
const OVERRIDES: { label: string; value: EntitlementTier | null; hint: string }[] = [
  { label: 'Auto', value: null, hint: 'Entitlement decides (trial / owned tier)' },
  { label: 'Lite', value: 'free', hint: 'Simulate the free tier — Pocket TTS' },
  { label: 'Pro', value: 'pro', hint: 'Simulate Pro — Pocket TTS' },
  { label: 'Ultra', value: 'ultra', hint: 'Simulate Ultra — Pocket TTS' },
];

const TIER_LABEL: Record<EntitlementTier, string> = { free: 'Lite (free)', pro: 'Pro', ultra: 'Ultra' };

function formatRemaining(ms: number): string {
  if (ms <= 0) return 'expired';
  const h = Math.floor(ms / 3_600_000);
  const d = Math.floor(h / 24);
  if (d >= 1) return `${d}d ${h % 24}h left`;
  if (h >= 1) return `${h}h left`;
  return `${Math.max(1, Math.floor(ms / 60_000))}m left`;
}

/**
 * Voice & Tier (s-voice-settings-ui — DEV TOGGLE + entitlement status). Reads/writes the
 * local-first entitlement (`/api/entitlement`): shows the effective tier + Pro-trial state and
 * lets us FORCE any tier WITHOUT a purchase so every voice/feature mode is testable. The forced
 * tier flows through the same `gateVoiceConfig` the brain uses, so flipping this actually changes
 * which voice the co-host speaks with.
 */
export function VoiceTierPanel() {
  const [snap, setSnap] = useState<EntitlementSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        setSnap(await getEntitlement(controller.signal));
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'load failed');
      }
    })();
    return () => controller.abort();
  }, []);

  async function run(fn: () => Promise<EntitlementSnapshot>) {
    setBusy(true);
    setError(null);
    try {
      setSnap(await fn());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'request failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl bg-surface border border-zinc-800 p-5 flex flex-col gap-4">
      <header>
        <h2 className="text-sm font-semibold tracking-tight">Voice &amp; tier</h2>
        <p className="text-xs text-zinc-500 mt-1">
          Which voice tier the co-host speaks with. The dev toggle forces a tier for testing without
          a purchase — it drives the same gate the avatar uses, so the spoken voice changes with it.
        </p>
      </header>

      {!snap ? (
        <p className="text-sm text-zinc-500">{error ? <span className="text-action">{error}</span> : 'Loading…'}</p>
      ) : (
        <>
          {/* Current state */}
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
            <div className="flex flex-col">
              <span className="text-[11px] uppercase tracking-wide text-zinc-500">Effective tier</span>
              <span className="font-medium text-zinc-100">{TIER_LABEL[snap.effectiveTier]}</span>
            </div>
            <div className="flex flex-col">
              <span className="text-[11px] uppercase tracking-wide text-zinc-500">Owned</span>
              <span className="text-zinc-300">{TIER_LABEL[snap.tier]}</span>
            </div>
            <div className="flex flex-col">
              <span className="text-[11px] uppercase tracking-wide text-zinc-500">Pro trial</span>
              <span className="text-zinc-300">
                {snap.trialActive ? (
                  <span className="text-ok">Active · {formatRemaining(snap.trialRemainingMs)}</span>
                ) : snap.trialUsed ? (
                  'Used'
                ) : (
                  'Available'
                )}
              </span>
            </div>
            {snap.devOverride && (
              <span className="ml-auto inline-flex items-center rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-attention/20 text-attention border border-attention/40">
                Dev override on
              </span>
            )}
          </div>

          {/* Dev tier toggle */}
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-zinc-300">Dev tier toggle</span>
            <div className="inline-flex rounded-lg bg-zinc-950 border border-zinc-800 p-1 gap-1 w-fit">
              {OVERRIDES.map((o) => {
                const active = snap.devOverride === o.value;
                return (
                  <button
                    key={o.label}
                    type="button"
                    title={o.hint}
                    disabled={busy}
                    onClick={() => void run(() => setDevOverride(o.value))}
                    className={[
                      'px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer',
                      'focus:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                      'disabled:opacity-50 disabled:cursor-not-allowed',
                      active ? 'bg-accent text-white shadow-sm' : 'text-zinc-400 hover:bg-zinc-800/80 hover:text-zinc-200',
                    ].join(' ')}
                  >
                    {o.label}
                  </button>
                );
              })}
            </div>
            <span className="text-[11px] text-zinc-500">
              For testing only. <span className="text-zinc-400">Auto</span> uses your real entitlement; the others
              simulate that tier. Production unlock is the trial / purchase below.
            </span>
          </div>

          {/* Trial / purchase actions */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy || snap.trialUsed || snap.tier !== 'free'}
              onClick={() => void run(activateTrial)}
              title={
                snap.trialUsed
                  ? 'The one-time Pro trial has already been used'
                  : snap.tier !== 'free'
                    ? 'Already on a paid tier'
                    : 'Unlock all Pro features for 3 days'
              }
              className="px-3 py-1.5 rounded-md text-xs font-medium bg-gradient-to-r from-accent to-accent-2 text-white shadow-sm cursor-pointer transition-opacity hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {snap.trialActive ? 'Pro trial active' : 'Start 3-day Pro trial'}
            </button>
            <span className="text-[11px] text-zinc-500">No card, no account — a local one-time trial of the Pro voices/features.</span>
          </div>

          {error && (
            <p className="text-xs text-action font-mono break-all rounded-md border border-action/40 bg-action/10 p-2.5">
              {error}
            </p>
          )}
        </>
      )}
    </section>
  );
}
