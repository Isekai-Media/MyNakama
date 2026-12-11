import type { FastifyInstance } from 'fastify';
import type { AgentRole } from '../../brain/agents/roles.js';
import type { AgentUsage } from '../../brain/agents/usage.js';

export interface AgentsRouteDeps {
  roles: readonly AgentRole[];
  usage: AgentUsage;
  /** Whether a role's module runs on this profile right now. */
  moduleActive: (moduleId: string) => boolean;
  /** The small tier's model on the chosen CLI; null = the user's chosen model serves it. */
  smallModel: () => string | null;
}

const NO_MODEL = 'no model (rules)';
const CHOSEN_MODEL = 'your chosen model';

/** Settings → Brain: the token economy, read-only. One row per role in the registry (the memory analyst is gone). */
export async function agentsRoutes(app: FastifyInstance, deps: AgentsRouteDeps): Promise<void> {
  app.get('/api/agents', async () => ({
    roles: deps.roles.map((r) => ({
      id: r.id,
      label: r.label,
      sentence: r.sentence,
      tier: r.tier,
      model: r.tier === 'none' ? NO_MODEL : r.tier === 'small' ? (deps.smallModel() ?? CHOSEN_MODEL) : CHOSEN_MODEL,
      budget: r.budget,
      callsToday: deps.usage.today(r.id),
      active: deps.moduleActive(r.module),
    })),
  }));
}
