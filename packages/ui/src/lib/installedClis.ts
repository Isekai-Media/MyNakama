/**
 * The brains a persona may pick: ONLY the CLIs the startup check found installed (ruling 2: "the
 * list of available would only come from the checked installed CLIs"). The source is the same detection the Agent
 * section reads (`GET /api/cli/companion`) beside the catalog of models; no new probe. A CLI that is not installed,
 * that Nakama has no adapter for, or whose models could not be read is not listed at all.
 */
import type { ConversationAgentCatalog, ConversationAgentConfig, ConversationAgentProvider } from '@nakama/contracts/cli';
import type { CliInstallationSnapshot } from './personaAgent.ts';

/** One brain on offer, with the model and effort a pick starts on (the catalog's first model, its default effort). */
export interface InstalledBrain {
  id: ConversationAgentProvider['id'];
  label: string;
  /** The install's version, as the detection read it. */
  version: string | null;
  start: ConversationAgentConfig;
}

/** The installed, runnable CLIs, in the order the detection found them. */
export function installedBrains(installation: CliInstallationSnapshot, catalog: ConversationAgentCatalog): InstalledBrain[] {
  const out: InstalledBrain[] = [];
  for (const cli of installation.clis) {
    if (!cli.installed || !cli.launchable) continue;
    const provider = catalog.providers.find((p) => p.id === cli.id);
    const first = provider?.available ? provider.models[0] : undefined;
    if (!provider || !first) continue;
    out.push({ id: provider.id, label: provider.label, version: cli.version, start: { provider: provider.id, model: first.model, effort: first.defaultReasoningEffort } });
  }
  return out;
}

/** The catalog's providers the editor's list may offer: the installed ones only. */
export function installedProviders(installation: CliInstallationSnapshot, catalog: ConversationAgentCatalog): ConversationAgentProvider[] {
  const ids = new Set(installedBrains(installation, catalog).map((b) => b.id));
  return catalog.providers.filter((p) => ids.has(p.id));
}
