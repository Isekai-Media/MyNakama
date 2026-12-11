import { daemonHttpUrl } from '../lib/daemon.ts';
import type { AgentBudget, AgentRoleId } from '@nakama/contracts/agents';
import type { ModelTier } from '@nakama/contracts/cli';

export interface AgentRoleView {
  id: AgentRoleId;
  label: string;
  sentence: string;
  tier: ModelTier;
  /** The model it will use, in plain words. */
  model: string;
  budget: AgentBudget;
  callsToday: number;
  /** Runs on this profile right now. */
  active: boolean;
}

export interface AgentsSnapshot {
  roles: AgentRoleView[];
}

export async function getAgents(signal?: AbortSignal): Promise<AgentsSnapshot> {
  const res = await fetch(daemonHttpUrl('/api/agents'), { signal });
  if (!res.ok) throw new Error(`agents ${res.status}`);
  return (await res.json()) as AgentsSnapshot;
}
