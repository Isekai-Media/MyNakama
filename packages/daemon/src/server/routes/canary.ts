import type { FastifyInstance } from 'fastify';
import type { CliCanary } from '../../cli/canary.js';
import type { CanaryStatus } from '../../cli/canaryTypes.js';
import type { PersonaManager } from '../../personas/manager.js';
import type { ChatRouteDeps } from './chat.js';

type SelfCheckDeps = ChatRouteDeps & {
  canary: CliCanary;
  manager: Pick<PersonaManager, 'get' | 'checkTarget'>;
  /** Re-detect the installed CLIs (the user's shell PATH, every install, each version). */
  redetect?: () => Promise<unknown>;
};

/** The one check, shared by the route, the brain switch and a persona start: re-detect the
 *  installed CLIs, then one short guarded turn on the CLI this persona launches. It needs no
 *  running persona and starts none; its status reads "running" before this returns a promise. */
export async function runSelfCheck(deps: SelfCheckDeps, personaId: string): Promise<CanaryStatus> {
  const target = await deps.manager.checkTarget(personaId);
  return deps.canary.checkFunction(target, deps.redetect);
}

export async function canaryRoutes(app: FastifyInstance, deps: SelfCheckDeps): Promise<void> {
  app.get<{ Params: { id: string } }>('/api/personas/:id/cli-check', async req =>
    deps.canary.status(deps.manager.get(req.params.id), (await deps.manager.checkTarget(req.params.id)).command));
  app.post<{ Params: { id: string } }>('/api/personas/:id/cli-check', async req => runSelfCheck(deps, req.params.id));
}
