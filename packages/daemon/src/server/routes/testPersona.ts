import type { FastifyInstance } from 'fastify';
import type { EventBus } from '../../core/eventBus.js';
import type { PersonaManager } from '../../personas/manager.js';
import { runPersonaTest } from '../../personas/tester.js';

interface TestPersonaRouteDeps {
  manager: PersonaManager;
  bus: EventBus;
}

export async function testPersonaRoutes(
  app: FastifyInstance,
  deps: TestPersonaRouteDeps,
): Promise<void> {
  app.post<{ Params: { id: string } }>(
    '/api/personas/:id/test',
    async (req, reply) => {
      try {
        const out = await runPersonaTest(req.params.id, {
          manager: deps.manager,
          bus: deps.bus,
        });
        return out;
      } catch (err) {
        return reply
          .status(400)
          .send({ error: 'cannot_test', message: err instanceof Error ? err.message : String(err) });
      }
    },
  );
}
