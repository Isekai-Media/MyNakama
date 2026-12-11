import type { FastifyInstance } from 'fastify';
import type { PersonaManager } from '../../personas/manager.js';
import { PersonaNotFoundError, type PersonaStore } from '../../personas/store.js';

export interface LifecycleRouteDeps {
  manager: PersonaManager;
  store: PersonaStore;
  /** The session transcript (personas/sessionTranscript): the persona's whole session, in one file. Absent: none. */
  sessionTranscript?: { pathFor(personaId: string): string | null };
}

export async function lifecycleRoutes(
  app: FastifyInstance,
  deps: LifecycleRouteDeps,
): Promise<void> {
  app.get<{ Params: { id: string }; Querystring: { limit?: string } }>(
    '/api/personas/:id/lifecycle',
    async (req, reply) => {
      const mod = deps.manager.get(req.params.id);
      if (!mod) {
        try {
          await deps.store.read(req.params.id);
        } catch (err) {
          if (err instanceof PersonaNotFoundError) {
            return reply.status(404).send({ error: 'not_found', id: req.params.id });
          }
          throw err;
        }
        return { personaId: req.params.id, state: 'stopped', transcriptPath: null, sessionTranscriptPath: deps.sessionTranscript?.pathFor(req.params.id) ?? null, bytesReceived: 0, entries: [] };
      }
      const limit = req.query.limit ? Math.max(1, Math.min(500, Number(req.query.limit))) : undefined;
      return {
        personaId: req.params.id,
        state: mod.state,
        detail: mod.detail,
        pid: mod.pid,
        transcriptPath: mod.transcriptPath,
        sessionTranscriptPath: deps.sessionTranscript?.pathFor(req.params.id) ?? null,
        bytesReceived: mod.bytesSeen,
        entries: mod.recentLifecycle(limit),
      };
    },
  );
}
