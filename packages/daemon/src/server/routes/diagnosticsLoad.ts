/**
 * The load timeline over HTTP (LT1): `GET /api/diagnostics/load` serves the last runs per source for the Settings
 * readout; `POST /api/diagnostics/load-steps` takes the desktop shell's start steps, `{ steps: [...] }`, each
 * validated field by field and only as `source: 'shell'` (the renderers send theirs on the avatar socket).
 */
import type { FastifyInstance } from 'fastify';
import type { LoadTimeline } from '../../diagnostics/loadTimeline.js';
import type { LoadStepSource } from '../../avatar/types.js';

/** The shell times a handful of steps per start; more in one post is not the shell. */
export const MAX_POSTED_STEPS = 32;
const POSTING_SOURCES: readonly LoadStepSource[] = ['shell'];

interface DiagnosticsLoadRouteDeps {
  timeline: LoadTimeline;
}

export async function diagnosticsLoadRoutes(app: FastifyInstance, deps: DiagnosticsLoadRouteDeps): Promise<void> {
  app.get('/api/diagnostics/load', async () => deps.timeline.snapshot());

  app.post('/api/diagnostics/load-steps', async (req, reply) => {
    const steps = (req.body as { steps?: unknown } | null)?.steps;
    if (!Array.isArray(steps) || steps.length === 0 || steps.length > MAX_POSTED_STEPS) {
      return reply.status(400).send({ error: 'bad_request', message: `steps: a list of 1 to ${MAX_POSTED_STEPS} load steps` });
    }
    const accepted = steps.filter((s) => deps.timeline.ingest(s, POSTING_SOURCES)).length;
    const result = { accepted, refused: steps.length - accepted };
    return accepted === 0 ? reply.status(400).send({ error: 'bad_request', ...result }) : result;
  });
}
