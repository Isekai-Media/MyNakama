import type { FastifyInstance } from 'fastify';
import { MAX_ALERTS, type AlertRing } from '../../stream/alerts/ring.js';

interface AlertsRouteDeps {
  ring: Pick<AlertRing, 'recent'>;
}

const DEFAULT_LIMIT = 200;

/** A whole number from 1 up, capped at the ring; anything else is the default. */
function parseLimit(raw: string | undefined): number {
  if (raw === undefined || !/^[1-9]\d*$/.test(raw)) return DEFAULT_LIMIT;
  return Math.min(MAX_ALERTS, Number(raw));
}

/** The alert history, oldest first. A daemon restart empties it (`stream/alerts/ring.ts`). */
export async function alertsRoutes(app: FastifyInstance, deps: AlertsRouteDeps): Promise<void> {
  app.get<{ Querystring: { limit?: string } }>('/api/alerts', async (req) => ({
    alerts: deps.ring.recent(parseLimit(req.query.limit)),
  }));
}
