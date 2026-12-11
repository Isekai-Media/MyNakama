import type { FastifyInstance } from 'fastify';
import { logger } from '../../core/logger.js';

interface ShutdownDeps {
  /** Pre-shutdown hook that kills PTYs, SB client, etc. */
  beforeExit: () => void | Promise<void>;
}

/**
 * POST /api/shutdown
 *
 * Graceful exit endpoint the Tauri shell calls when the window is closed.
 * The handler responds immediately so the caller doesn't block, then runs
 * the cleanup hooks and exits the process.
 *
 * Access is checked by the shared local-control Origin/Host hook in http.ts.
 * A loopback bind alone does not exclude web pages open on this machine.
 */
export async function shutdownRoute(
  app: FastifyInstance,
  deps: ShutdownDeps,
): Promise<void> {
  app.post('/api/shutdown', async (_req, reply) => {
    logger.info('shutdown requested via HTTP');
    void reply.status(202).send({ ok: true });

    // Defer cleanup so the reply flushes first.
    setImmediate(() => {
      void (async () => {
        try {
          await deps.beforeExit();
        } catch (err) {
          logger.warn({ err }, 'shutdown beforeExit threw');
        }
        try {
          await app.close();
        } catch (err) {
          logger.warn({ err }, 'shutdown app.close threw');
        }
        logger.info('shutdown complete — exiting');
        process.exit(0);
      })();
    });
  });
}
