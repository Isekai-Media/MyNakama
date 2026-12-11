import type { FastifyInstance } from 'fastify';
import { readClaudeMd, writeClaudeMd } from '../../personas/claudeMd.js';
import { PersonaNotFoundError, type PersonaStore } from '../../personas/store.js';

interface ClaudeMdRouteDeps {
  store: PersonaStore;
  personasDir: string;
}

interface WriteBody {
  content: string;
}

/** Free-form instructions retain the previous document-save allowance. */
const INSTRUCTIONS_BODY_LIMIT_BYTES = 1024 * 1024;

export async function claudeMdRoutes(
  app: FastifyInstance,
  deps: ClaudeMdRouteDeps,
): Promise<void> {
  app.get<{ Params: { id: string } }>(
    '/api/personas/:id/claudemd',
    async (req, reply) => {
      try {
        const persona = await deps.store.read(req.params.id);
        return await readClaudeMd(persona, deps.personasDir);
      } catch (err) {
        if (err instanceof PersonaNotFoundError) {
          return reply.status(404).send({ error: 'not_found', id: req.params.id });
        }
        throw err;
      }
    },
  );

  app.put<{ Params: { id: string }; Body: WriteBody }>(
    '/api/personas/:id/claudemd',
    { bodyLimit: INSTRUCTIONS_BODY_LIMIT_BYTES },
    async (req, reply) => {
      if (typeof req.body?.content !== 'string') {
        return reply.status(400).send({ error: 'missing_content' });
      }
      try {
        const persona = await deps.store.read(req.params.id);
        const path = await writeClaudeMd(persona, deps.personasDir, req.body.content);
        return { ok: true, path };
      } catch (err) {
        if (err instanceof PersonaNotFoundError) {
          return reply.status(404).send({ error: 'not_found', id: req.params.id });
        }
        throw err;
      }
    },
  );
}
