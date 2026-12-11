/**
 * Model tiers for the agent roles, resolved through the CLI adapter registry (CLI only, never
 * keys): `small` is the adapter's own cheap model when the registry names one; `default` is the
 * user's chosen model (no flag added); `none` spends nothing (a rule-based role).
 */
import { CLI_ADAPTERS, type CliAdapterId } from './adapters.js';
import { adapterForCommand, emit, stripFlag } from './companion.js';
import type { ModelTier } from '@nakama/contracts/cli';
export type { ModelTier } from '@nakama/contracts/cli';

/** The model id a tier asks for on this CLI, or null when the user's choice stands. */
export function tierModel(tier: ModelTier, adapterId: CliAdapterId): string | null {
  if (tier !== 'small') return null;
  return CLI_ADAPTERS.find((a) => a.id === adapterId)?.tiers?.small ?? null;
}

/** A role's launch on its tier: the tier's model replaces any model the launch names. */
export function withTier<T extends { command: string; args: readonly string[] }>(cli: T, tier: ModelTier): T {
  const adapter = adapterForCommand(cli.command);
  const model = adapter ? tierModel(tier, adapter.id) : null;
  if (!adapter || !model) return cli;
  return { ...cli, args: [...emit(adapter.model, model), ...stripFlag(cli.args, adapter.model)] };
}
