import type { FastifyInstance } from 'fastify';
import type { ChatDispatcher } from '../../stream/chat/dispatcher.js';

interface RepliesRouteDeps {
  dispatcher: ChatDispatcher;
}

export async function repliesRoutes(
  app: FastifyInstance,
  deps: RepliesRouteDeps,
): Promise<void> {
  app.get<{ Querystring: { limit?: string } }>('/api/replies', async (req) => {
    const limit = req.query.limit ? Math.max(1, Math.min(500, Number(req.query.limit))) : 200;
    return { events: deps.dispatcher.recent(limit) };
  });
}
