import type { FastifyInstance } from 'fastify';
import type { PersonaManager } from '../../personas/manager.js';
import type { PersonaStore } from '../../personas/store.js';
import { DAEMON_VERSION, DAEMON_COMMIT } from '../../version.js';
import { panelProofState } from '../panelProof.js';

export interface HealthDeps {
  sbConnected: () => boolean;
  sbState: () => 'connected' | 'disconnected' | 'reconnecting';
  personas: PersonaStore;
  manager: PersonaManager;
}

export async function healthRoute(app: FastifyInstance, deps: HealthDeps): Promise<void> {
  app.get('/api/health', async () => {
    const counts = await deps.personas.counts();
    const running = deps.manager.runningCount();
    return {
      ok: true,
      version: DAEMON_VERSION,
      commit: DAEMON_COMMIT,
      sbConnected: deps.sbConnected(),
      sbState: deps.sbState(),
      personas: { ...counts, running },
      panelProof: panelProofState(app),
    };
  });
}
