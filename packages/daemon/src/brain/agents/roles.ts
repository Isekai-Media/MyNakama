/**
 * Nakama's agent roles, one registry: what each does, the profiles it runs on (its module in the
 * profile registry), its model tier and its budget. Thinking costs the user's own tokens, so
 * every model role has a ceiling, and the watcher spends nothing. The ids, their order and their
 * names are the contract's catalog (`AGENT_ROLE_IDS`, `AGENT_ROLE_LABEL`); this file adds the rest.
 */
import type { NakamaProfile } from '../../settings/profile.js';
import type { ModelTier } from '../../cli/tiers.js';
import { MODULE_IDS } from '../../settings/profileModules.js';
import { AGENT_ROLE_IDS, AGENT_ROLE_LABEL, type AgentBudget, type AgentRoleId } from '@nakama/contracts/agents';

export interface AgentRole {
  id: AgentRoleId;
  label: string;
  /** One plain sentence: what it does and when it thinks. */
  sentence: string;
  profiles: readonly NakamaProfile[];
  tier: ModelTier;
  budget: AgentBudget;
  /** The module that runs it (settings/profileModules.ts). */
  module: string;
}

/** The brain: at most this many answers an hour to the streamer's own voice. */
export const BRAIN_BUDGET: AgentBudget = { callsPerHour: 30, maxTokensPerCall: 800 };
/** The chat CLI: the watcher's budget, the same thirty an hour the brain spent on chat before the topology. */
export const CHAT_BUDGET: AgentBudget = { callsPerHour: 30, maxTokensPerCall: 800 };
/** The data scientist: the session digest and the pass over the stream (each every 10 minutes by default, Settings →
 *  General → Brain, only when something new was saved), the notes jobs the Brain hands over and the Brain's questions.
 *  Chosen, not measured: at both timers' floors the digest and the pass are 12, and at least 3
 *  are left for what the user asks (pinned by `memory/secondBrain/timerBudget.test.ts`). */
export const DATA_BUDGET: AgentBudget = { callsPerHour: 16, maxTokensPerCall: 1200 };
/** The choreographer: a few behaviour scripts an hour at most, written ahead of time. */
const CHOREOGRAPHER_BUDGET: AgentBudget = { callsPerHour: 2, maxTokensPerCall: 1500 };
const NO_BUDGET: AgentBudget = { callsPerHour: 0, maxTokensPerCall: 0 };

const STREAMER: readonly NakamaProfile[] = ['streamer'];
const BOTH: readonly NakamaProfile[] = ['streamer', 'desktop'];

type RoleRow = Omit<AgentRole, 'id' | 'label'>;
const ROWS: Readonly<Record<AgentRoleId, RoleRow>> = {
  watcher: {
    tier: 'none', budget: NO_BUDGET, profiles: STREAMER, module: MODULE_IDS.chatWatcher,
    sentence: 'Reads the chat with simple rules and wakes the chat side only for a mention, a question or a new face, at no cost.',
  },
  brain: {
    tier: 'default', budget: BRAIN_BUDGET, profiles: BOTH, module: MODULE_IDS.companionBrain,
    sentence: 'Answers your voice on the AI you chose, and is the only one that can make your companion do anything.',
  },
  chat: {
    tier: 'default', budget: CHAT_BUDGET, profiles: STREAMER, module: MODULE_IDS.chatWatcher,
    sentence: 'Answers chat, questions and alerts with no tools, and tells the brain what is worth knowing.',
  },
  data: {
    tier: 'default', budget: DATA_BUDGET, profiles: BOTH, module: MODULE_IDS.companionBrain,
    sentence: 'Keeps your companion\'s long-term record of viewers and streams, and answers what the brain asks about it.',
  },
  choreographer: {
    tier: 'default', budget: CHOREOGRAPHER_BUDGET, profiles: STREAMER, module: MODULE_IDS.choreographer,
    sentence: 'Writes your companion\'s little routines ahead of time, so playing them costs nothing.',
  },
};

export const AGENT_ROLES: readonly AgentRole[] = AGENT_ROLE_IDS.map((id) => ({ id, label: AGENT_ROLE_LABEL[id], ...ROWS[id] }));

export function roleById(id: string): AgentRole | undefined {
  return AGENT_ROLES.find((r) => r.id === id);
}
