/**
 * The agent's status on the Overview, pure so each rule has its test. Three things: who
 * the agent is with its grant level, whether it is listening, and Disconnect (the card's button). Read from the door's
 * grant view only (`GET /api/plugins`, no token hash).
 */
import type { Tone } from '@nakama/kit';
import type { PluginLevel } from '@nakama/contracts/plugin';
import type { AgentDoorView, AgentGrant } from '../../api/plugins.ts';

/** A grant level in plain words. Draft wording. */
export const LEVEL_WORDS: Readonly<Record<PluginLevel, string>> = { companion: 'Companion level', full: 'Full access' };

interface AgentStatus {
  id: string;
  name: string;
  kind: string;
  level: string;
  /** Its calls are heard: not paused by the user, and not waiting on the user after a change since approval. */
  listening: boolean;
  state: { tone: Tone; label: string };
}

export function agentStatus(grant: AgentGrant): AgentStatus {
  const state = grant.suspended ? { tone: 'warning' as const, label: 'Waiting for you' }
    : grant.paused ? { tone: 'idle' as const, label: 'Paused' }
      : { tone: 'ok' as const, label: 'Listening' };
  return {
    id: grant.id,
    name: grant.name,
    kind: grant.kind,
    level: LEVEL_WORDS[grant.level] ?? LEVEL_WORDS.companion,
    listening: state.label === 'Listening',
    state,
  };
}

/** The agents the Overview names: none before the door is read, and none when none was ever paired. */
export function agentsShown(view: AgentDoorView | null): AgentStatus[] {
  return view ? view.grants.map(agentStatus) : [];
}

/** The view once the door has disconnected one agent; the others stay. */
export function afterDisconnect(view: AgentDoorView | null, id: string): AgentDoorView | null {
  return view && { ...view, grants: view.grants.filter((g) => g.id !== id) };
}
