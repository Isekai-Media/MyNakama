/** The folded editor and Agent body share this contract; no page/runtime imports. */
import type { ConversationAgentConfig, ConversationAgentFields } from '@nakama/contracts/cli';
import type { CompanionCliChoice } from '@nakama/contracts/cli';
import type { CompanionCliStatus } from '@nakama/contracts/cli';

export type { ConversationAgentConfig, ConversationAgentCatalog, ConversationAgentSaveResult } from '@nakama/contracts/cli';
export type { CliInstallationCheck } from '@nakama/contracts/cli';
/** The companion endpoint's installation view: every install of each CLI, the choice saved in
 *  Settings (never a catalog default), and where the search PATH came from. */
export interface CliInstallationSnapshot {
  clis: CompanionCliStatus[];
  detectedAt: number | null;
  choice?: CompanionCliChoice | null;
  pathSource?: 'shell' | 'daemon';
}
export type BrainPersonaConfig = import('../api/types.ts').PersonaConfig & ConversationAgentFields;

/** A save response owns only fields that have not been edited since submission. */
export function mergeSavedDraft<T extends object>(submitted: T, saved: T, current: T): T {
  const result = { ...saved };
  for (const key of Object.keys(current) as Array<keyof T>) {
    if (JSON.stringify(current[key]) !== JSON.stringify(submitted[key])) result[key] = current[key];
  }
  return result;
}

/** The persona editor's tab map (`personaSections.ts`) reads these keys instead of repeating them. */
export const AGENT_FIELD_KEYS = ['brain'] as const;
export const AGENT_SECTION = { id: 'agent', title: 'Agent', after: 'general', before: 'voice' } as const;
/** Discovery only. Saving uses the editor's existing persona POST/PUT path. */
export const AGENT_CATALOG_PATH = '/api/cli/conversation';
/** GET the latest detection; POST re-detects (no tokens, and no proof by itself). */
export const AGENT_DETECTION_PATH = '/api/cli/companion';
/** PUT { cli, path }: run this detected install instead of the first one on the PATH. */
export const AGENT_INSTALL_PATH = '/api/cli/companion/install';

export interface PersonaAgentSectionProps {
  value: ConversationAgentConfig | undefined;
  onChange: (value: ConversationAgentConfig) => void;
  /** Absent for an unsaved persona; installation detection still works. */
  personaId?: string;
  /** The persona's own CLI command: the brain it runs when nothing is saved in Settings. */
  cli?: { command: string; args: readonly string[] };
}

