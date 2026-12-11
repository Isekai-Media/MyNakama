import type { FastifyInstance } from 'fastify';
import { isForegroundKind, type ForegroundKind } from '../../brain/agents/presence.js';

export interface WellbeingRouteDeps {
  /** One idle-time sample (with the foreground kind when the shell knows it); true when a stretch was queued. */
  sample: (at: number, idleMs: number, foreground?: ForegroundKind) => Promise<boolean>;
}

/** The desktop shell reports the OS idle time about once a minute, and the foreground app's coarse kind
 *  (game, browser, editor, video, other); never a title or a path. A kind it does not know is ignored. */
export async function wellbeingRoutes(app: FastifyInstance, deps: WellbeingRouteDeps): Promise<void> {
  app.post<{ Body: unknown }>('/api/wellbeing/activity', async (req, reply) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as { idleMs?: unknown; foreground?: unknown }) : {};
    const { idleMs, foreground } = body;
    if (typeof idleMs !== 'number' || !Number.isSafeInteger(idleMs) || idleMs < 0) {
      return reply.status(400).send({ error: 'bad_sample', message: 'idleMs must be a whole number of milliseconds' });
    }
    const at = Date.now();
    const stretched = isForegroundKind(foreground) ? await deps.sample(at, idleMs, foreground) : await deps.sample(at, idleMs);
    return { stretched };
  });
}
